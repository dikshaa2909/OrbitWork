import { z } from "zod";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";

import { Query } from "@/lib/supabase";
import { DATABASE_ID, MEMBERS_ID, ROLES_ID } from "@/config";
import { deny, withWorkspaceAuth } from "@/lib/auth-middleware";
import { HIERARCHY_LEVELS } from "@/lib/permissions/catalog";
import { assertCanAssignRole, isProfileOwner, isReportOf } from "@/lib/permissions/engine";
import { hydrateWorkspaceMembers, logPermissionAudit } from "@/lib/permissions/server";
import { Role } from "@/features/roles/types";

import { Member, MemberRole } from "../types";

const app = new Hono()
  .get(
    "/",
    zValidator("query", z.object({ workspaceId: z.string() })),
    withWorkspaceAuth({ permission: "members:view" }),
    async (c) => {
      const databases = c.get("databases");
      const { workspaceId } = c.req.valid("query");

      const [members, rolesRes] = await Promise.all([
        databases.listDocuments<Member>(
          DATABASE_ID,
          MEMBERS_ID,
          [Query.equal("workspaceId", workspaceId)]
        ),
        databases
          .listDocuments<Role & { $id?: string }>(DATABASE_ID, ROLES_ID, [
            Query.equal("workspaceId", workspaceId),
          ])
          .catch(() => ({ documents: [] as Array<Role & { $id?: string }> })),
      ]);

      const roleNameMap = new Map<string, string>();
      for (const r of rolesRes.documents) {
        const rId = r.$id || r.id;
        if (rId) roleNameMap.set(rId, r.name);
      }

      const hydrated = await hydrateWorkspaceMembers(members.documents);
      const populatedMembers = hydrated.map((member) => ({
        ...member,
        roleName: (member.roleId && roleNameMap.get(member.roleId)) || (member.role as string),
      }));

      return c.json({
        data: {
          ...members,
          documents: populatedMembers,
        },
      });
    }
  )
  .get(
    "/current",
    zValidator("query", z.object({ workspaceId: z.string() })),
    withWorkspaceAuth(),
    async (c) => {
      const member = c.get("member");
      return c.json({ data: member });
    }
  )
  .delete(
    "/:memberId",
    withWorkspaceAuth({ resource: "member" }),
    async (c) => {
      const { memberId } = c.req.param();
      const databases = c.get("databases");
      const workspace = c.get("workspace");
      const actorMember = c.get("member");
      const permissions = c.get("permissions");
      const memberToDelete = c.get("resolvedResource") as Member;

      const allMembersInWorkspace = await databases.listDocuments(
        DATABASE_ID,
        MEMBERS_ID,
        [Query.equal("workspaceId", memberToDelete.workspaceId)]
      );

      const isSelf = actorMember.id === memberToDelete.$id || actorMember.id === memberToDelete.id;
      if (!isSelf && !permissions.can("members:remove")) {
        return c.json(
          {
            error: "Forbidden: 'members:remove' permission required",
            requiredPermission: "members:remove",
            canRequest: true,
          },
          403
        );
      }

      const isTargetOwner = workspace.userId === memberToDelete.userId;
      if (isTargetOwner) {
        return c.json(
          {
            error:
              "Cannot delete or leave workspace as owner. Transfer ownership or delete the workspace.",
          },
          403
        );
      }

      if (allMembersInWorkspace.total === 1) {
        return c.json({ error: "Cannot delete the only member" }, 400);
      }

      await databases.deleteDocument(DATABASE_ID, MEMBERS_ID, memberId);

      await logPermissionAudit(databases, {
        workspaceId: memberToDelete.workspaceId,
        actorMemberId: actorMember.id,
        action: "DELETE",
        entityType: "MEMBER_ROLE",
        entityId: memberId,
        oldValues: { removedUserId: memberToDelete.userId },
      });

      return c.json({ data: { $id: memberToDelete.$id } });
    }
  )
  .patch(
    "/:memberId",
    withWorkspaceAuth({ resource: "member", permission: "members:roles.assign" }),
    zValidator(
      "json",
      z.object({
        role: z.nativeEnum(MemberRole).optional(),
        roleId: z.string().nullish(),
        reportsToId: z.string().nullish(),
      })
    ),
    async (c) => {
      const { memberId } = c.req.param();
      const { role, roleId, reportsToId } = c.req.valid("json");
      const databases = c.get("databases");
      const workspace = c.get("workspace");
      const actorMember = c.get("member");
      const profile = c.get("permissionProfile");
      const memberToUpdate = c.get("resolvedResource") as Member;

      const allMembersInWorkspace = await databases.listDocuments(
        DATABASE_ID,
        MEMBERS_ID,
        [Query.equal("workspaceId", memberToUpdate.workspaceId)]
      );

      const isActorOwner = isProfileOwner(profile, workspace);

      const isTargetOwner = workspace.userId === memberToUpdate.userId;
      if (isTargetOwner && !isActorOwner) {
        return c.json({ error: "Cannot modify workspace owner" }, 403);
      }

      // Anti-escalation: Target member's current level check
      if (!isActorOwner) {
        let targetCurrentLevel: number = HIERARCHY_LEVELS.MEMBER;
        if (memberToUpdate.roleId) {
          const curRole = await databases
            .getDocument<Role>(DATABASE_ID, ROLES_ID, memberToUpdate.roleId)
            .catch(() => null);
          if (curRole && curRole.level !== undefined) {
            targetCurrentLevel = curRole.level;
          }
        } else if (memberToUpdate.role === MemberRole.ADMIN) {
          targetCurrentLevel = HIERARCHY_LEVELS.ADMIN;
        }
        if (targetCurrentLevel <= profile.role.level) {
          return c.json(
            {
              error: `Cannot modify member whose rank (${targetCurrentLevel}) is at or above your level (${profile.role.level})`,
            },
            403
          );
        }
      }

      // Anti-escalation: New base `role` check (blocks Admin -> OWNER promotion)
      if (role !== undefined) {
        const baseRoleLevelMap: Record<MemberRole, number> = {
          [MemberRole.OWNER]: HIERARCHY_LEVELS.OWNER,
          [MemberRole.ADMIN]: HIERARCHY_LEVELS.ADMIN,
          [MemberRole.PROJECT_MANAGER]: HIERARCHY_LEVELS.PROJECT_MANAGER,
          [MemberRole.MEMBER]: HIERARCHY_LEVELS.MEMBER,
          [MemberRole.VIEWER]: HIERARCHY_LEVELS.VIEWER,
          [MemberRole.GUEST]: HIERARCHY_LEVELS.GUEST,
        };
        const targetBaseLevel = baseRoleLevelMap[role] ?? HIERARCHY_LEVELS.MEMBER;
        const roleCheck = assertCanAssignRole(profile, targetBaseLevel, workspace);
        if (!roleCheck.allowed) {
          return deny(c, roleCheck.reason || "Cannot assign target role");
        }
      }

      // Anti-escalation: New `roleId` check (same workspace + hierarchy level check)
      if (roleId) {
        const targetRole = await databases
          .getDocument<Role>(DATABASE_ID, ROLES_ID, roleId)
          .catch(() => null);
        if (!targetRole || targetRole.workspaceId !== memberToUpdate.workspaceId) {
          return c.json({ error: "Role not found in this workspace" }, 400);
        }
        const roleIdCheck = assertCanAssignRole(profile, targetRole.level, workspace);
        if (!roleIdCheck.allowed) {
          return deny(c, roleIdCheck.reason || "Cannot assign target roleId");
        }
      }

      if (allMembersInWorkspace.total === 1 && !isTargetOwner && role && role !== MemberRole.ADMIN) {
        return c.json({ error: "Cannot downgrade the only member" }, 400);
      }

      // Check circular & cross-workspace reporting line
      if (reportsToId) {
        if (reportsToId === memberId) {
          return c.json({ error: "Member cannot report to themselves" }, 400);
        }
        const lookupMap = new Map<string, { id: string; reportsToId?: string | null }>();
        for (const m of allMembersInWorkspace.documents) {
          const mId = (m.id || (m as unknown as { $id?: string }).$id) as string;
          const rId = (m as Record<string, unknown>).reportsToId as string | null | undefined;
          lookupMap.set(mId, { id: mId, reportsToId: rId || null });
        }
        if (!lookupMap.has(reportsToId)) {
          return c.json({ error: "Manager must belong to this workspace" }, 400);
        }
        if (isReportOf(memberId, reportsToId, lookupMap)) {
          return c.json({ error: "Circular reporting hierarchy detected" }, 400);
        }
      }

      const updateData: Record<string, unknown> = {};
      if (role !== undefined) updateData.role = role;
      if (roleId !== undefined) updateData.roleId = roleId || null;
      if (reportsToId !== undefined) updateData.reportsToId = reportsToId || null;

      await databases.updateDocument(DATABASE_ID, MEMBERS_ID, memberId, updateData);

      await logPermissionAudit(databases, {
        workspaceId: memberToUpdate.workspaceId,
        actorMemberId: actorMember.id,
        action: "ASSIGN",
        entityType: "MEMBER_ROLE",
        entityId: memberId,
        oldValues: { roleId: memberToUpdate.roleId, role: memberToUpdate.role },
        newValues: { roleId: roleId || null, role },
      });

      return c.json({ data: { $id: memberToUpdate.$id, ...updateData } });
    }
  );

export default app;
