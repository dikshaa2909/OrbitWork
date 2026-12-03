import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";

import { ID, Query, createAdminClient } from "@/lib/supabase";
import { verifyWorkspaceMemberId, withWorkspaceAuth } from "@/lib/auth-middleware";
import {
  DATABASE_ID,
  MEMBERS_ID,
  ROLES_ID,
  TEAM_MEMBERS_ID,
  TEAMS_ID,
} from "@/config";
import { can } from "@/lib/permissions/engine";
import { logPermissionAudit } from "@/lib/permissions/server";
import { Member } from "@/features/members/types";
import {
  addTeamMemberSchema,
  createTeamSchema,
  Team,
  TeamMember,
  updateTeamSchema,
} from "../types";

const app = new Hono()
  // 1. List teams for workspace
  .get(
    "/",
    zValidator("query", z.object({ workspaceId: z.string() })),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const { workspaceId } = c.req.valid("query");

      const { users } = await createAdminClient();

      try {
        const teamsDocs = await databases.listDocuments<Team>(
          DATABASE_ID,
          TEAMS_ID,
          [Query.equal("workspaceId", workspaceId), Query.orderAsc("name")]
        );

        // Fetch team members to compute memberCount
        const teamIds = teamsDocs.documents.map((t) => (t.id || t.$id) as string);
        let teamMembersDocs: TeamMember[] = [];
        if (teamIds.length > 0) {
          try {
            const tmRes = await databases.listDocuments<TeamMember>(
              DATABASE_ID,
              TEAM_MEMBERS_ID,
              [Query.contains("teamId", teamIds)]
            );
            teamMembersDocs = tmRes.documents;
          } catch {
            teamMembersDocs = [];
          }
        }

        // Fetch workspace members for lead info
        const membersDocs = await databases.listDocuments<Member>(
          DATABASE_ID,
          MEMBERS_ID,
          [Query.equal("workspaceId", workspaceId)]
        );
        const membersMap = new Map<string, Member>();
        await Promise.all(
          membersDocs.documents.map(async (m) => {
            const mId = (m.id || (m as unknown as { $id?: string }).$id) as string;
            try {
              const u = await users.get(m.userId);
              membersMap.set(mId, {
                ...m,
                name: u.name || u.email,
                email: u.email,
              });
            } catch {
              membersMap.set(mId, m);
            }
          })
        );

        const countsByTeam = new Map<string, number>();
        for (const tm of teamMembersDocs) {
          countsByTeam.set(tm.teamId, (countsByTeam.get(tm.teamId) || 0) + 1);
        }

        const teams = teamsDocs.documents.map((t) => {
          const tId = (t.id || t.$id) as string;
          return {
            ...t,
            id: tId,
            memberCount: countsByTeam.get(tId) || 0,
            leadMember: t.leadMemberId ? membersMap.get(t.leadMemberId) || null : null,
          };
        });

        return c.json({ data: teams });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : "Failed to fetch teams";
        return c.json({ error: message, data: [] }, 200);
      }
    }
  )

  // 2. Org hierarchy & tree
  .get(
    "/hierarchy",
    zValidator("query", z.object({ workspaceId: z.string() })),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const { workspaceId } = c.req.valid("query");

      const { users } = await createAdminClient();

      try {
        const [membersRes, teamsRes, rolesRes] = await Promise.all([
          databases.listDocuments<Member>(DATABASE_ID, MEMBERS_ID, [
            Query.equal("workspaceId", workspaceId),
          ]),
          databases.listDocuments<Team>(DATABASE_ID, TEAMS_ID, [
            Query.equal("workspaceId", workspaceId),
          ]).catch(() => ({ documents: [] })),
          databases.listDocuments(DATABASE_ID, ROLES_ID, [
            Query.equal("workspaceId", workspaceId),
          ]).catch(() => ({ documents: [] })),
        ]);

        const populatedMembers = await Promise.all(
          membersRes.documents.map(async (m) => {
            const mId = (m.id || (m as unknown as { $id?: string }).$id) as string;
            let name = "";
            let email = "";
            try {
              const u = await users.get(m.userId);
              name = u.name || u.email;
              email = u.email;
            } catch {
              // ignore
            }
            return {
              id: mId,
              $id: mId,
              userId: m.userId,
              name,
              email,
              role: m.role,
              roleId: (m as Record<string, unknown>).roleId as string | null || null,
              reportsToId: (m as Record<string, unknown>).reportsToId as string | null || null,
            };
          })
        );

        return c.json({
          data: {
            members: populatedMembers,
            teams: teamsRes.documents,
            roles: rolesRes.documents,
          },
        });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : "Failed to load hierarchy";
        return c.json({ error: message }, 500);
      }
    }
  )

  // 3. Create team
  .post(
    "/",
    zValidator("json", createTeamSchema),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const { workspaceId, name, description, leadMemberId, parentTeamId } =
        c.req.valid("json");

      if (!can(profile, "workspace:settings.edit") && !can(profile, "members:roles.assign")) {
        return c.json({ error: "Forbidden: insufficient permissions to manage teams" }, 403);
      }

      let resolvedLeadMemberId: string | null = null;
      if (leadMemberId) {
        const validLead = await verifyWorkspaceMemberId(databases, workspaceId, leadMemberId);
        if (!validLead) {
          return c.json({ error: "Invalid leadMemberId: must belong to workspace members" }, 400);
        }
        resolvedLeadMemberId = validLead.$id || validLead.id;
      }

      const teamId = ID.unique();
      const team = await databases.createDocument(
        DATABASE_ID,
        TEAMS_ID,
        teamId,
        {
          workspaceId,
          name,
          description: description || null,
          leadMemberId: resolvedLeadMemberId,
          parentTeamId: parentTeamId || null,
        }
      );

      // If lead member specified, add to team_members
      if (resolvedLeadMemberId) {
        try {
          await databases.createDocument(
            DATABASE_ID,
            TEAM_MEMBERS_ID,
            ID.unique(),
            {
              teamId,
              memberId: resolvedLeadMemberId,
            }
          );
        } catch {
          // ignore duplicate
        }
      }

      await logPermissionAudit(databases, {
        workspaceId,
        actorMemberId: profile.id,
        action: "CREATE",
        entityType: "TEAM",
        entityId: teamId,
        newValues: { name, leadMemberId: resolvedLeadMemberId, parentTeamId },
      });

      return c.json({ data: team });
    }
  )

  // 4. Update team
  .patch(
    "/:teamId",
    zValidator("json", updateTeamSchema),
    withWorkspaceAuth({ resource: "org_team", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const team = c.get("resolvedResource") as Team;
      const { teamId } = c.req.param();
      const updates = c.req.valid("json");

      if (!can(profile, "workspace:settings.edit") && !can(profile, "members:roles.assign")) {
        return c.json({ error: "Forbidden" }, 403);
      }

      let resolvedLeadUpdate: string | null | undefined = undefined;
      if (updates.leadMemberId !== undefined) {
        if (updates.leadMemberId) {
          const validLead = await verifyWorkspaceMemberId(
            databases,
            team.workspaceId,
            updates.leadMemberId
          );
          if (!validLead) {
            return c.json({ error: "Invalid leadMemberId: must belong to workspace members" }, 400);
          }
          resolvedLeadUpdate = validLead.$id || validLead.id;
        } else {
          resolvedLeadUpdate = null;
        }
      }

      const updated = await databases.updateDocument(
        DATABASE_ID,
        TEAMS_ID,
        teamId,
        {
          ...(updates.name ? { name: updates.name } : {}),
          ...(updates.description !== undefined ? { description: updates.description } : {}),
          ...(resolvedLeadUpdate !== undefined ? { leadMemberId: resolvedLeadUpdate } : {}),
          ...(updates.parentTeamId !== undefined ? { parentTeamId: updates.parentTeamId } : {}),
        }
      );

      await logPermissionAudit(databases, {
        workspaceId: team.workspaceId,
        actorMemberId: profile.id,
        action: "UPDATE",
        entityType: "TEAM",
        entityId: teamId,
        newValues: updates,
      });

      return c.json({ data: updated });
    }
  )

  // 5. Delete team
  .delete(
    "/:teamId",
    withWorkspaceAuth({ resource: "org_team", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const team = c.get("resolvedResource") as Team;
      const { teamId } = c.req.param();

      if (!can(profile, "workspace:settings.edit") && !can(profile, "members:roles.assign")) {
        return c.json({ error: "Forbidden" }, 403);
      }

      // Remove team members
      try {
        const teamMembers = await databases.listDocuments<{ id?: string; $id?: string }>(
          DATABASE_ID,
          TEAM_MEMBERS_ID,
          [Query.equal("teamId", teamId)]
        );
        for (const tm of teamMembers.documents) {
          const tmId = (tm.id || tm.$id) as string;
          if (tmId) {
            await databases.deleteDocument(DATABASE_ID, TEAM_MEMBERS_ID, tmId);
          }
        }
      } catch {
        // ignore
      }

      await databases.deleteDocument(DATABASE_ID, TEAMS_ID, teamId);

      await logPermissionAudit(databases, {
        workspaceId: team.workspaceId,
        actorMemberId: profile.id,
        action: "DELETE",
        entityType: "TEAM",
        entityId: teamId,
        oldValues: { name: team.name },
      });

      return c.json({ data: { id: teamId } });
    }
  )

  // 6. Get team members
  .get(
    "/:teamId/members",
    withWorkspaceAuth({ resource: "org_team", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const { teamId } = c.req.param();

      const { users } = await createAdminClient();

      const teamMembers = await databases.listDocuments<TeamMember>(
        DATABASE_ID,
        TEAM_MEMBERS_ID,
        [Query.equal("teamId", teamId)]
      );

      const memberIds = teamMembers.documents.map((tm) => tm.memberId);
      let members: Member[] = [];
      if (memberIds.length > 0) {
        const mDocs = await databases.listDocuments<Member>(
          DATABASE_ID,
          MEMBERS_ID,
          [Query.contains("id", memberIds)]
        );
        members = await Promise.all(
          mDocs.documents.map(async (m) => {
            try {
              const u = await users.get(m.userId);
              return {
                ...m,
                name: u.name || u.email,
                email: u.email,
              };
            } catch {
              return m;
            }
          })
        );
      }

      return c.json({ data: members });
    }
  )

  // 7. Add member to team
  .post(
    "/:teamId/members",
    zValidator("json", addTeamMemberSchema),
    withWorkspaceAuth({ resource: "org_team", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const team = c.get("resolvedResource") as Team;
      const { teamId } = c.req.param();
      const { memberId } = c.req.valid("json");

      if (!can(profile, "workspace:settings.edit") && !can(profile, "members:roles.assign")) {
        return c.json({ error: "Forbidden" }, 403);
      }

      const validMember = await verifyWorkspaceMemberId(databases, team.workspaceId, memberId);
      if (!validMember) {
        return c.json({ error: "Invalid memberId: must belong to workspace members" }, 400);
      }
      const targetMemberId = validMember.$id || validMember.id;

      // Check existing
      const existing = await databases.listDocuments(
        DATABASE_ID,
        TEAM_MEMBERS_ID,
        [Query.equal("teamId", teamId), Query.equal("memberId", targetMemberId)]
      );
      if (existing.total > 0) {
        return c.json({ data: existing.documents[0] });
      }

      const doc = await databases.createDocument(
        DATABASE_ID,
        TEAM_MEMBERS_ID,
        ID.unique(),
        {
          teamId,
          memberId: targetMemberId,
        }
      );

      return c.json({ data: doc });
    }
  )

  // 8. Remove member from team
  .delete(
    "/:teamId/members/:memberId",
    withWorkspaceAuth({ resource: "org_team", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const { teamId, memberId } = c.req.param();

      if (!can(profile, "workspace:settings.edit") && !can(profile, "members:roles.assign")) {
        return c.json({ error: "Forbidden" }, 403);
      }

      const existing = await databases.listDocuments<{ id?: string; $id?: string }>(
        DATABASE_ID,
        TEAM_MEMBERS_ID,
        [Query.equal("teamId", teamId), Query.equal("memberId", memberId)]
      );

      for (const doc of existing.documents) {
        const docId = (doc.id || doc.$id) as string;
        if (docId) {
          await databases.deleteDocument(DATABASE_ID, TEAM_MEMBERS_ID, docId);
        }
      }

      return c.json({ data: { teamId, memberId } });
    }
  );

export default app;
