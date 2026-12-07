import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";

import {
  ACADEMIC_TEAM_MEMBERS_ID,
  ACADEMIC_TEAMS_ID,
  BATCHES_ID,
  CHANNEL_MEMBERS_ID,
  CHANNELS_ID,
  DATABASE_ID,
  INVITE_LINKS_ID,
  MEMBERS_ID,
  ROLES_ID,
  TASKS_ID,
  TEAM_GUIDES_ID,
} from "@/config";
import {
  assignGuideSchema,
  createAcademicTeamSchema,
  type AcademicTeam,
  type AcademicTeamMember,
  type Batch,
  type TeamGuide,
} from "@/features/college/types";
import type { Task } from "@/features/tasks/types";
import { withWorkspaceAuth } from "@/lib/auth-middleware";
import {
  demoteAcademicTeamMember,
  promoteAcademicTeamLead,
} from "@/lib/college/team-lead";
import { generateSecureInviteCode } from "@/lib/invite-code";
import { ID, Query, getAdminDatabases, getSupabaseAdminClient } from "@/lib/supabase";
import {
  assertAssignedGuide,
  isHodActor,
  verifyWorkspaceMemberId,
} from "../services/auth-guards";
import { computeTeamTaskMetrics } from "../services/team-progress.service";
import { resolveWorkspaceUserDirectory } from "../services/user-enrichment.service";

const app = new Hono()
  .get(
    "/batches/:batchId/teams",
    withWorkspaceAuth({ resource: "batch" }),
    async (c) => {
      const { batchId } = c.req.param();
      const batch = c.get("resolvedResource") as Batch;
      const adminDatabases = getAdminDatabases("college:list-teams");

      try {
        const teamsDoc = await adminDatabases.listDocuments<AcademicTeam>(
          DATABASE_ID,
          ACADEMIC_TEAMS_ID,
          [Query.equal("batch_id", batchId), Query.orderAsc("team_code")]
        );

        const teamIds = teamsDoc.documents.map((t) => t.id);
        const membersByTeam = new Map<string, AcademicTeamMember[]>();
        const guidesByTeam = new Map<string, TeamGuide[]>();
        let userDir = new Map<string, { name: string; email: string }>();

        if (teamIds.length > 0) {
          const [allMembersDoc, allGuidesDoc] = await Promise.all([
            adminDatabases.listDocuments<AcademicTeamMember>(
              DATABASE_ID,
              ACADEMIC_TEAM_MEMBERS_ID,
              [Query.contains("team_id", teamIds)]
            ),
            adminDatabases.listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
              Query.contains("team_id", teamIds),
            ]),
          ]);

          for (const m of allMembersDoc.documents) {
            const list = membersByTeam.get(m.team_id) || [];
            list.push(m);
            membersByTeam.set(m.team_id, list);
          }

          for (const g of allGuidesDoc.documents) {
            const list = guidesByTeam.get(g.team_id) || [];
            list.push(g);
            guidesByTeam.set(g.team_id, list);
          }

          const allMemberIds = Array.from(
            new Set(
              [
                ...allMembersDoc.documents.map((m) => m.member_id),
                ...allGuidesDoc.documents.map((g) => g.guide_member_id),
                ...teamsDoc.documents.map((t) => t.lead_member_id),
              ].filter(Boolean) as string[]
            )
          );

          userDir = await resolveWorkspaceUserDirectory(
            adminDatabases,
            batch.workspace_id,
            allMemberIds
          );
        }

        const enrichedTeams = teamsDoc.documents.map((t) => {
          const tMembers = membersByTeam.get(t.id) || [];
          const tGuides = guidesByTeam.get(t.id) || [];

          return {
            ...t,
            lead_name: userDir.get(t.lead_member_id)?.name || "Lead",
            lead_email: userDir.get(t.lead_member_id)?.email || "",
            members: tMembers.map((m) => ({
              ...m,
              name: userDir.get(m.member_id)?.name || "Member",
              email: userDir.get(m.member_id)?.email || "",
            })),
            guides: tGuides.map((g) => ({
              ...g,
              name: userDir.get(g.guide_member_id)?.name || "Guide",
              email: userDir.get(g.guide_member_id)?.email || "",
            })),
          };
        });

        return c.json({ data: enrichedTeams });
      } catch (err: unknown) {
        console.error("Error listing teams:", err);
        return c.json({ data: [] });
      }
    }
  )

  .post(
    "/batches/:batchId/teams",
    withWorkspaceAuth({ resource: "batch" }),
    zValidator("json", createAcademicTeamSchema),
    async (c) => {
      const user = c.get("user");
      const { batchId } = c.req.param();
      const { teamCode, title, abstract, leadMemberId, memberIds, guideMemberId } =
        c.req.valid("json");
      const batch = c.get("resolvedResource") as Batch;
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const member = c.get("member");

      const adminDatabases = getAdminDatabases("college:create-team");

      const isGuideOrManager =
        profile.role.name?.toLowerCase().includes("project manager") ||
        profile.role.name?.toLowerCase().includes("faculty") ||
        profile.role.name?.toLowerCase().includes("guide") ||
        profile.role.level <= 20 ||
        profile.isWorkspaceOwner ||
        permissions.can("college:teams.create") ||
        permissions.can("college:teams.manage");

      if (!isGuideOrManager) {
        return c.json(
          {
            error: "Forbidden: 'college:teams.create' permission required",
            requiredPermission: "college:teams.create",
            canRequest: true,
          },
          403
        );
      }

      const existingTeams = await adminDatabases
        .listDocuments<AcademicTeam>(DATABASE_ID, ACADEMIC_TEAMS_ID, [
          Query.equal("batch_id", batchId),
          Query.equal("team_code", teamCode),
          Query.limit(1),
        ])
        .catch(() => ({ total: 0, documents: [] as AcademicTeam[] }));

      if (existingTeams.total > 0) {
        return c.json(
          {
            error: `Group code '${teamCode}' already exists in this batch. Please use a distinct group code.`,
          },
          409
        );
      }

      // Validate canonical public.members.id (TEXT) for guide, lead, and all roster members
      let targetGuideId = member.id;
      let guideUserId: string | null =
        !profile.isWorkspaceOwner && profile.role.level <= 20 ? user.$id : null;

      if (guideMemberId) {
        const validGuide = await verifyWorkspaceMemberId(
          adminDatabases,
          batch.workspace_id,
          guideMemberId
        );
        if (!validGuide) {
          return c.json(
            { error: "Invalid guideMemberId: must belong to workspace members" },
            400
          );
        }
        targetGuideId = validGuide.$id || validGuide.id;
        guideUserId = validGuide.userId;
      }

      let resolvedLeadId: string = targetGuideId;
      let hasStudentLead = false;
      if (leadMemberId) {
        const validLead = await verifyWorkspaceMemberId(
          adminDatabases,
          batch.workspace_id,
          leadMemberId
        );
        if (!validLead) {
          return c.json(
            { error: "Invalid leadMemberId: must belong to workspace members" },
            400
          );
        }
        resolvedLeadId = validLead.$id || validLead.id;
        hasStudentLead = true;
      }

      const validatedExtraMemberIds: string[] = [];
      if (Array.isArray(memberIds) && memberIds.length > 0) {
        for (const rawMemberId of memberIds) {
          const validRosterMember = await verifyWorkspaceMemberId(
            adminDatabases,
            batch.workspace_id,
            rawMemberId
          );
          if (!validRosterMember) {
            return c.json(
              {
                error: `Invalid memberId '${rawMemberId}': must belong to workspace members`,
              },
              400
            );
          }
          const canonicalId = validRosterMember.$id || validRosterMember.id;
          if (canonicalId !== resolvedLeadId && !validatedExtraMemberIds.includes(canonicalId)) {
            validatedExtraMemberIds.push(canonicalId);
          }
        }
      }

      // Create backing Jira project for this academic team
      let projectId: string | null = null;
      try {
        const { data: project } = await getSupabaseAdminClient()
          .from("projects")
          .insert({
            name: `${teamCode} - ${title}`,
            workspaceId: batch.workspace_id,
          })
          .select()
          .single();
        if (project) {
          projectId = project.id;
        }
      } catch {
        // Project insert optional fallback
      }

      const teamId = ID.unique();
      const now = new Date().toISOString();
      let newTeam: AcademicTeam;
      try {
        newTeam = await adminDatabases.createDocument<AcademicTeam>(
          DATABASE_ID,
          ACADEMIC_TEAMS_ID,
          teamId,
          {
            id: teamId,
            batch_id: batchId,
            project_id: projectId,
            team_code: teamCode,
            title,
            abstract: abstract || null,
            lead_member_id: resolvedLeadId,
            created_at: now,
            updated_at: now,
          }
        );
      } catch (err: unknown) {
        console.error("Error creating academic team:", err);
        const msg = err instanceof Error ? err.message : "Failed to create team";
        return c.json({ error: msg }, 400);
      }

      // Assign guide using canonical member.id (TEXT)
      await adminDatabases
        .createDocument<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, ID.unique(), {
          team_id: teamId,
          guide_member_id: targetGuideId,
          assigned_at: now,
        })
        .catch(() => null);

      if (hasStudentLead) {
        await adminDatabases
          .createDocument<AcademicTeamMember>(
            DATABASE_ID,
            ACADEMIC_TEAM_MEMBERS_ID,
            ID.unique(),
            {
              team_id: teamId,
              member_id: resolvedLeadId,
              role: "LEAD",
              joined_at: now,
            }
          )
          .catch(() => null);
      }

      for (const canonicalId of validatedExtraMemberIds) {
        await adminDatabases
          .createDocument<AcademicTeamMember>(
            DATABASE_ID,
            ACADEMIC_TEAM_MEMBERS_ID,
            ID.unique(),
            {
              team_id: teamId,
              member_id: canonicalId,
              role: "MEMBER",
              joined_at: now,
            }
          )
          .catch(() => null);
      }

      // Create dedicated team chat channel
      let channelId: string | null = null;
      try {
        channelId = ID.unique();
        await adminDatabases.createDocument(DATABASE_ID, CHANNELS_ID, channelId, {
          id: channelId,
          workspace_id: batch.workspace_id,
          type: "TEAM",
          name: `${teamCode.toUpperCase()} Discussion`,
          description: `Private chat channel for ${title}`,
          team_id: teamId,
          created_by: user.$id,
          is_archived: false,
          created_at: now,
          updated_at: now,
        });

        if (guideUserId) {
          await adminDatabases.createDocument(
            DATABASE_ID,
            CHANNEL_MEMBERS_ID,
            ID.unique(),
            {
              channel_id: channelId,
              member_id: guideUserId,
              role: "OWNER",
              joined_at: now,
            }
          );
        }
      } catch {
        // Channel setup error ignored
      }

      // Generate and persist student join code — fail explicitly if invite_links insert fails
      const cleanPrefix =
        teamCode.replace(/[^A-Za-z0-9]/g, "").substring(0, 5).toUpperCase() || "GRP";
      const studentJoinCode = `${cleanPrefix}-${generateSecureInviteCode(6)}`;

      try {
        await adminDatabases.createDocument(
          DATABASE_ID,
          INVITE_LINKS_ID,
          ID.unique(),
          {
            workspaceId: batch.workspace_id,
            code: studentJoinCode,
            academic_team_id: teamId,
            batch_id: batchId,
            target_role: "STUDENT",
            label: `Student Join Code for ${teamCode}`,
            created_by_member_id: member.id,
            maxUses: 10,
            uses: 0,
            revoked: false,
            created_at: now,
          }
        );
      } catch (inviteErr: unknown) {
        // Clean up team so we never return an unusable join code
        await adminDatabases
          .deleteDocument(DATABASE_ID, ACADEMIC_TEAMS_ID, teamId)
          .catch(() => null);
        console.error("Failed to create invite link for team:", inviteErr);
        return c.json(
          { error: "Failed to generate student invite link for this academic team" },
          500
        );
      }

      return c.json({
        data: {
          ...newTeam,
          student_join_code: studentJoinCode,
          channel_id: channelId,
        },
      });
    }
  )

  .post(
    "/teams/:teamId/assign-guide",
    withWorkspaceAuth({ resource: "team", permission: "college:guides.assign" }),
    zValidator("json", assignGuideSchema),
    async (c) => {
      const { teamId } = c.req.param();
      const { guideMemberId } = c.req.valid("json");
      const { batch } = c.get("resolvedResource") as {
        team: AcademicTeam;
        batch: Batch;
      };

      const adminDatabases = getAdminDatabases("college:assign-guide");

      const validGuide = await verifyWorkspaceMemberId(
        adminDatabases,
        batch.workspace_id,
        guideMemberId
      );
      if (!validGuide) {
        return c.json(
          { error: "Invalid guideMemberId: must belong to workspace members" },
          400
        );
      }
      const canonicalGuideId = validGuide.$id || validGuide.id;

      const existing = await adminDatabases.listDocuments<TeamGuide>(
        DATABASE_ID,
        TEAM_GUIDES_ID,
        [
          Query.equal("team_id", teamId),
          Query.equal("guide_member_id", canonicalGuideId),
        ]
      );

      if (existing.documents.length === 0) {
        await adminDatabases.createDocument<TeamGuide>(
          DATABASE_ID,
          TEAM_GUIDES_ID,
          ID.unique(),
          {
            team_id: teamId,
            guide_member_id: canonicalGuideId,
            assigned_at: new Date().toISOString(),
          }
        );
      }

      return c.json({
        data: { teamId, guideMemberId: canonicalGuideId, assigned: true },
      });
    }
  )

  .patch(
    "/teams/:teamId/members/:memberId/role",
    withWorkspaceAuth({ resource: "team" }),
    zValidator("json", z.object({ role: z.enum(["LEAD", "MEMBER"]) })),
    async (c) => {
      const user = c.get("user");
      const { teamId, memberId } = c.req.param();
      const { role } = c.req.valid("json");
      const { team } = c.get("resolvedResource") as {
        team: AcademicTeam;
        batch: Batch;
      };
      const actorMember = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");

      const adminDatabases = getAdminDatabases("college:update-member-role");
      const supabaseAdmin = getSupabaseAdminClient();

      const hasGroupManageAccess =
        isHodActor(profile, permissions, collegePersona) ||
        permissions.can("college:teams.manage_members") ||
        permissions.can("college:groups.manage");

      await assertAssignedGuide(
        adminDatabases,
        teamId,
        actorMember.id,
        hasGroupManageAccess,
        user.$id
      );

      const { data: existingMember } = await supabaseAdmin
        .from("academic_team_members")
        .select("id, member_id")
        .eq("team_id", teamId)
        .or(`member_id.eq.${memberId},id.eq.${memberId}`)
        .limit(1)
        .maybeSingle();

      const candidateMemberId = existingMember?.member_id || memberId;
      const validMember = await verifyWorkspaceMemberId(
        adminDatabases,
        c.get("workspaceId"),
        candidateMemberId
      );
      if (!validMember) {
        return c.json(
          { error: "Invalid memberId: must belong to workspace members" },
          400
        );
      }
      const actualMemberId = validMember.$id || validMember.id;

      if (role === "LEAD") {
        await promoteAcademicTeamLead({ teamId, memberId: actualMemberId });
        return c.json({ data: { teamId, memberId: actualMemberId, role: "LEAD" } });
      }

      await demoteAcademicTeamMember({
        teamId,
        memberId: actualMemberId,
        currentLeadMemberId: team.lead_member_id,
      });

      return c.json({ data: { teamId, memberId: actualMemberId, role: "MEMBER" } });
    }
  )

  .post(
    "/teams/:teamId/promote-lead",
    withWorkspaceAuth({ resource: "team" }),
    zValidator("json", z.object({ studentMemberId: z.string() })),
    async (c) => {
      const user = c.get("user");
      const { teamId } = c.req.param();
      const { studentMemberId } = c.req.valid("json");
      const { batch } = c.get("resolvedResource") as {
        team: AcademicTeam;
        batch: Batch;
      };
      const actorMember = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");

      const adminDatabases = getAdminDatabases("college:promote-team-lead");

      const hasGroupManageAccess =
        isHodActor(profile, permissions, collegePersona) ||
        permissions.can("college:teams.manage_members") ||
        permissions.can("college:groups.manage");

      await assertAssignedGuide(
        adminDatabases,
        teamId,
        actorMember.id,
        hasGroupManageAccess,
        user.$id
      );

      const validLead = await verifyWorkspaceMemberId(
        adminDatabases,
        batch.workspace_id,
        studentMemberId
      );
      if (!validLead) {
        return c.json(
          { error: "Invalid studentMemberId: must belong to workspace members" },
          400
        );
      }
      const targetStudentMemberId = validLead.$id || validLead.id;

      await promoteAcademicTeamLead({
        teamId,
        memberId: targetStudentMemberId,
      });

      try {
        const rolesDoc = await adminDatabases.listDocuments<{
          id: string;
          name: string;
        }>(DATABASE_ID, ROLES_ID, [Query.equal("workspaceId", batch.workspace_id)]);
        const leadRole = rolesDoc.documents.find(
          (r) =>
            r.name.toLowerCase().includes("team lead") ||
            r.name.toLowerCase().includes("lead")
        );
        if (leadRole) {
          await adminDatabases.updateDocument(
            DATABASE_ID,
            MEMBERS_ID,
            targetStudentMemberId,
            { roleId: leadRole.id }
          );
        }
      } catch {
        // Ignore role update fallback
      }

      return c.json({
        data: {
          teamId,
          leadMemberId: targetStudentMemberId,
          success: true,
        },
      });
    }
  )

  .delete(
    "/teams/:teamId/members/:memberId",
    withWorkspaceAuth({ resource: "team" }),
    async (c) => {
      const user = c.get("user");
      const { teamId, memberId } = c.req.param();
      const { team } = c.get("resolvedResource") as {
        team: AcademicTeam;
        batch: Batch;
      };
      const actorMember = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");

      const adminDatabases = getAdminDatabases("college:remove-team-member");

      const hasGroupManageAccess =
        isHodActor(profile, permissions, collegePersona) ||
        permissions.can("college:teams.manage_members") ||
        permissions.can("college:groups.manage");

      await assertAssignedGuide(
        adminDatabases,
        teamId,
        actorMember.id,
        hasGroupManageAccess,
        user.$id
      );

      const targetMembers = await adminDatabases.listDocuments<AcademicTeamMember>(
        DATABASE_ID,
        ACADEMIC_TEAM_MEMBERS_ID,
        [Query.equal("team_id", teamId), Query.equal("member_id", memberId)]
      );

      for (const m of targetMembers.documents) {
        const mId = m.id || (m as unknown as { $id?: string }).$id;
        if (mId) {
          await adminDatabases.deleteDocument(
            DATABASE_ID,
            ACADEMIC_TEAM_MEMBERS_ID,
            mId
          );
        }
      }

      if (team.lead_member_id === memberId) {
        await demoteAcademicTeamMember({
          teamId,
          memberId,
          currentLeadMemberId: team.lead_member_id,
        });
      }

      return c.json({ data: { success: true, teamId, memberId } });
    }
  )

  .get(
    "/guide/my-groups",
    zValidator(
      "query",
      z.object({
        workspaceId: z.string().trim().min(1),
      })
    ),
    withWorkspaceAuth(),
    async (c) => {
      const user = c.get("user");
      const member = c.get("member");
      const workspaceId = c.get("workspaceId");

      const adminDatabases = getAdminDatabases("college:get-guide-groups");

      const [guideTeamsDoc, batchesDoc] = await Promise.all([
        adminDatabases.listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
          Query.contains("guide_member_id", Array.from(new Set([member.id, user.$id]))),
        ]),
        adminDatabases.listDocuments<Batch>(DATABASE_ID, BATCHES_ID, [
          Query.equal("workspace_id", workspaceId),
        ]),
      ]);

      const batchIds = batchesDoc.documents.map((b) => b.id);
      const teamIds = guideTeamsDoc.documents.map((g) => g.team_id);
      if (teamIds.length === 0 || batchIds.length === 0) {
        return c.json({ data: [] });
      }

      const teamsDoc = await adminDatabases.listDocuments<AcademicTeam>(
        DATABASE_ID,
        ACADEMIC_TEAMS_ID,
        [Query.contains("id", teamIds), Query.contains("batch_id", batchIds)]
      );

      return c.json({ data: teamsDoc.documents });
    }
  )

  .get(
    "/guide/dashboard",
    zValidator(
      "query",
      z.object({
        workspaceId: z.string().trim().min(1),
      })
    ),
    withWorkspaceAuth(),
    async (c) => {
      const user = c.get("user");
      const workspaceId = c.get("workspaceId");
      const member = c.get("member");

      const adminDatabases = getAdminDatabases("college:get-guide-dashboard");

      const [guideTeamsDoc, batchesDoc] = await Promise.all([
        adminDatabases.listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
          Query.contains("guide_member_id", Array.from(new Set([member.id, user.$id]))),
        ]),
        adminDatabases.listDocuments<Batch>(DATABASE_ID, BATCHES_ID, [
          Query.equal("workspace_id", workspaceId),
        ]),
      ]);

      const batchIds = batchesDoc.documents.map((b) => b.id);
      const teamIds = guideTeamsDoc.documents.map((g) => g.team_id);
      if (teamIds.length === 0 || batchIds.length === 0) {
        return c.json({
          data: {
            groups: [],
            totalStudents: 0,
            totalPendingReviews: 0,
            batches: batchesDoc.documents,
          },
        });
      }

      const [teamsDoc, allTeamMembersDoc, memberMap, inviteLinksDoc, channelsDoc] =
        await Promise.all([
          adminDatabases.listDocuments<AcademicTeam>(
            DATABASE_ID,
            ACADEMIC_TEAMS_ID,
            [
              Query.contains("id", teamIds),
              Query.contains("batch_id", batchIds),
              Query.orderAsc("team_code"),
            ]
          ),
          adminDatabases.listDocuments<AcademicTeamMember>(
            DATABASE_ID,
            ACADEMIC_TEAM_MEMBERS_ID,
            [Query.contains("team_id", teamIds)]
          ),
          resolveWorkspaceUserDirectory(adminDatabases, workspaceId),
          adminDatabases.listDocuments<{
            id: string;
            code: string;
            academic_team_id?: string;
            revoked?: boolean;
          }>(DATABASE_ID, INVITE_LINKS_ID, [
            Query.equal("workspaceId", workspaceId),
            Query.equal("revoked", false),
          ]),
          adminDatabases.listDocuments<{ id: string; team_id?: string }>(
            DATABASE_ID,
            CHANNELS_ID,
            [Query.equal("workspace_id", workspaceId), Query.contains("team_id", teamIds)]
          ),
        ]);

      const batchMap = new Map<string, string>();
      for (const b of batchesDoc.documents) {
        batchMap.set(b.id, b.name);
      }

      const channelByTeam = new Map<string, string>();
      for (const ch of channelsDoc.documents) {
        if (ch.team_id) channelByTeam.set(ch.team_id, ch.id);
      }

      const codeByTeam = new Map<string, string>();
      for (const link of inviteLinksDoc.documents) {
        if (link.academic_team_id && !codeByTeam.has(link.academic_team_id)) {
          codeByTeam.set(link.academic_team_id, link.code);
        }
      }

      const teamLeadMap = new Map<string, string | null>();
      for (const t of teamsDoc.documents) {
        teamLeadMap.set(t.id, t.lead_member_id || null);
      }

      const membersByTeam = new Map<
        string,
        Array<{
          id: string;
          memberId: string;
          name: string;
          email: string;
          role: "LEAD" | "MEMBER";
          joined_at?: string;
        }>
      >();

      for (const tm of allTeamMembersDoc.documents) {
        const u = memberMap.get(tm.member_id) || {
          id: tm.member_id,
          name: "Student",
          email: "",
        };
        const list = membersByTeam.get(tm.team_id) || [];
        const officialLeadId = teamLeadMap.get(tm.team_id);
        const isOfficialLead = officialLeadId
          ? tm.member_id === officialLeadId
          : tm.role === "LEAD";
        list.push({
          id: tm.id || (tm as unknown as { $id?: string }).$id || tm.member_id,
          memberId: tm.member_id,
          name: u.name,
          email: u.email,
          role: isOfficialLead ? "LEAD" : "MEMBER",
          joined_at: tm.joined_at,
        });
        membersByTeam.set(tm.team_id, list);
      }

      const projectIds = teamsDoc.documents
        .map((t) => t.project_id)
        .filter(Boolean) as string[];
      let tasksDoc: { documents: Task[] } = { documents: [] };
      if (projectIds.length > 0) {
        tasksDoc = await adminDatabases
          .listDocuments<Task>(DATABASE_ID, TASKS_ID, [
            Query.contains("projectId", projectIds),
          ])
          .catch(() => ({ documents: [] as Task[] }));
      }

      const tasksByProject = new Map<string, Task[]>();
      for (const t of tasksDoc.documents) {
        const list = tasksByProject.get(t.projectId) || [];
        list.push(t);
        tasksByProject.set(t.projectId, list);
      }

      let totalStudents = 0;
      let totalPendingReviews = 0;

      const groups = teamsDoc.documents.map((team) => {
        const roster = membersByTeam.get(team.id) || [];
        totalStudents += roster.length;

        const teamTasks = team.project_id
          ? tasksByProject.get(team.project_id) || []
          : [];
        const metrics = computeTeamTaskMetrics(teamTasks);
        const pendingTasksCount = teamTasks.filter(
          (t) => t.verification_status === "PENDING_GUIDE_REVIEW"
        ).length;
        totalPendingReviews += pendingTasksCount;

        return {
          id: team.id,
          project_id: team.project_id || null,
          team_code: team.team_code,
          title: team.title,
          abstract: team.abstract || null,
          batch_id: team.batch_id,
          batch_name: batchMap.get(team.batch_id) || "Default Batch",
          student_join_code: codeByTeam.get(team.id) || `${team.team_code}-JOIN`,
          channel_id: channelByTeam.get(team.id) || null,
          lead_member_id: team.lead_member_id || null,
          roster,
          tasks: teamTasks.map((t) => ({
            ...t,
            assignee: {
              name: memberMap.get(t.assigneeId)?.name || "Student",
              email: memberMap.get(t.assigneeId)?.email || "",
              id: t.assigneeId,
            },
          })),
          pendingTasksCount,
          totalTasksCount: metrics.total_tasks,
          completedTasksCount: metrics.completed_tasks,
        };
      });

      return c.json({
        data: {
          groups,
          totalStudents,
          totalPendingReviews,
          batches: batchesDoc.documents,
        },
      });
    }
  );

export default app;
