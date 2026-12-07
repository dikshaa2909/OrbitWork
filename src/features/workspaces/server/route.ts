import { z } from "zod";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { endOfMonth, startOfMonth, subMonths } from "date-fns";

import { ID, Query, DocumentModel, getAdminDatabases } from "@/lib/supabase";

import { Member, MemberRole } from "@/features/members/types";
import { TaskStatus } from "@/features/tasks/types";
import { getMember } from "@/features/members/utils";
import { Role } from "@/features/roles/types";

import { generateSecureInviteCode, WORKSPACE_INVITE_ALPHABET } from "@/lib/invite-code";
import { sessionMiddleware } from "@/lib/session-middleware";
import { withWorkspaceAuth } from "@/lib/auth-middleware";
import {
  DATABASE_ID,
  IMAGES_BUCKET_ID,
  MEMBERS_ID,
  PROJECTS_ID,
  SPRINTS_ID,
  TASKS_ID,
  WORKSPACES_ID,
  INVITE_LINKS_ID,
  ROLES_ID,
  ROLE_PERMISSIONS_ID,
  BATCHES_ID,
} from "@/config";
import { HIERARCHY_LEVELS } from "@/lib/permissions/catalog";
import { getEffectivePermissions, isProfileOwner } from "@/lib/permissions/engine";
import { logPermissionAudit } from "@/lib/permissions/server";

import { Workspace } from "../types";
import { createWorkspaceSchema, updateWorkspaceSchema } from "../schemas";

const app = new Hono()
  .get("/", sessionMiddleware, async (c) => {
    const user = c.get("user");
    const databases = c.get("databases");

    const members = await databases.listDocuments<Member>(
      DATABASE_ID,
      MEMBERS_ID,
      [Query.equal("userId", user.$id)]
    );

    if (members.total === 0) {
      return c.json({ data: { documents: [], total: 0 } });
    }

    const workspaceIds = members.documents.map((member) => member.workspaceId);

    const workspaces = await databases.listDocuments<Workspace>(
      DATABASE_ID,
      WORKSPACES_ID,
      [Query.orderDesc("created_at"), Query.contains("id", workspaceIds)]
    );

    return c.json({ data: workspaces });
  })
  // Static route MUST precede /:workspaceId
  .get(
    "/lookup-invite",
    sessionMiddleware,
    zValidator("query", z.object({ code: z.string().min(1) })),
    async (c) => {
      const adminDatabases = getAdminDatabases("workspaces:lookup-invite");
      const { code } = c.req.valid("query");

      const workspaces = await adminDatabases.listDocuments<Workspace>(
        DATABASE_ID,
        WORKSPACES_ID,
        [Query.equal("inviteCode", code.trim()), Query.limit(1)]
      );

      if (workspaces.total === 0) {
        return c.json({ error: "Invalid or expired invite code" }, 404);
      }

      const workspace = workspaces.documents[0];
      return c.json({
        data: {
          $id: workspace.$id,
          id: workspace.id || workspace.$id,
          name: workspace.name,
          imageUrl: workspace.imageUrl,
          inviteCode: workspace.inviteCode,
        },
      });
    }
  )
  .get(
    "/:workspaceId/bootstrap",
    zValidator(
      "query",
      z.object({
        projectId: z.string().optional(),
        previewRoleId: z.string().optional(),
      })
    ),
    withWorkspaceAuth(),
    async (c) => {
      const databases = c.get("databases");
      const workspace = c.get("workspace");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissionsCtx = c.get("permissions");
      const collegePersona = c.get("collegePersona");
      const { projectId, previewRoleId } = c.req.valid("query");

      let resolvedPermissions = projectId
        ? getEffectivePermissions(profile, projectId)
        : permissionsCtx.effective;
      let resolvedRole = permissionsCtx.role;
      let isPreview = false;

      if (
        previewRoleId &&
        (profile.isWorkspaceOwner ||
          profile.role.level <= HIERARCHY_LEVELS.ADMIN)
      ) {
        try {
          const [previewRoleDoc, permsDocs] = await Promise.all([
            databases.getDocument<Role>(DATABASE_ID, ROLES_ID, previewRoleId),
            databases.listDocuments<{ permissionKey: string; allowed: boolean }>(
              DATABASE_ID,
              ROLE_PERMISSIONS_ID,
              [Query.equal("roleId", previewRoleId), Query.equal("allowed", true)]
            ),
          ]);
          if (!previewRoleDoc || previewRoleDoc.workspaceId !== c.get("workspaceId")) {
            return c.json({ error: "Preview role not found in this workspace" }, 403);
          }
          const previewMap: Record<string, boolean> = {};
          for (const p of permsDocs.documents) {
            previewMap[p.permissionKey] = true;
          }
          resolvedPermissions = previewMap;
          resolvedRole = {
            id: previewRoleDoc.id,
            name: previewRoleDoc.name,
            level: previewRoleDoc.level,
            color: previewRoleDoc.color,
            isSystem: previewRoleDoc.isSystem,
            permissions: permsDocs.documents.map((p) => p.permissionKey),
          };
          isPreview = true;
        } catch {
          // Ignore invalid previewRoleId and return real capabilities
        }
      }

      return c.json({
        data: {
          workspace,
          member,
          role: {
            id: resolvedRole.id,
            name: resolvedRole.name,
            level: resolvedRole.level,
            color: resolvedRole.color,
            isSystem: resolvedRole.isSystem,
          },
          permissions: resolvedPermissions,
          isPreview,
          collegePersona,
        },
      });
    }
  )
  .get(
    "/:workspaceId",
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const workspace = c.get("workspace");
      return c.json({ data: workspace });
    }
  )
  .get(
    "/:workspaceId/info",
    sessionMiddleware,
    async (c) => {
      const databases = c.get("databases");
      const user = c.get("user");
      const { workspaceId } = c.req.param();
      const code = c.req.query("code");

      const adminDatabases = getAdminDatabases("workspaces:info");
      const workspace = await adminDatabases.getDocument<Workspace>(
        DATABASE_ID,
        WORKSPACES_ID,
        workspaceId
      );

      // Check membership
      const member = await getMember({
        databases,
        workspaceId,
        userId: user.$id,
      });

      // If not an existing member, require valid invite code (workspace code or active invite link)
      if (!member) {
        let isValidCode = false;
        if (
          code &&
          workspace.inviteCode &&
          workspace.inviteCode.toUpperCase() === code.trim().toUpperCase()
        ) {
          isValidCode = true;
        } else if (code) {
          try {
            const links = await adminDatabases.listDocuments<{
              expiresAt?: string;
              maxUses?: number;
              uses?: number;
            }>(DATABASE_ID, INVITE_LINKS_ID, [
              Query.equal("workspaceId", workspaceId),
              Query.equal("code", code.trim().toUpperCase()),
              Query.equal("revoked", false),
              Query.limit(1),
            ]);
            if (links.total > 0) {
              const link = links.documents[0];
              const notExpired = !link.expiresAt || new Date(link.expiresAt) > new Date();
              const notExhausted = !link.maxUses || (link.uses ?? 0) < link.maxUses;
              if (notExpired && notExhausted) {
                isValidCode = true;
              }
            }
          } catch {
            // If table lookup fails
          }
        }

        if (!isValidCode) {
          return c.json({ error: "Valid invite code or workspace membership required" }, 403);
        }
      }

      return c.json({
        data: {
          $id: workspace.$id,
          id: workspace.id || workspace.$id,
          name: workspace.name,
          imageUrl: workspace.imageUrl,
        },
      });
    }
  )
  .post(
    "/",
    zValidator("form", createWorkspaceSchema),
    sessionMiddleware,
    async (c) => {
      const databases = c.get("databases");
      const storage = c.get("storage");
      const user = c.get("user");

      const { name, type, batchName, academicYear, image } = c.req.valid("form");

      let uploadedImageUrl: string | undefined;

      if (image instanceof File) {
        try {
          const file = await storage.createFile(IMAGES_BUCKET_ID, ID.unique(), image);

          uploadedImageUrl = storage.getFileUrl(
            IMAGES_BUCKET_ID,
            file.$id || file.id
          );
        } catch (err) {
          return c.json(
            { error: err instanceof Error ? err.message : "Invalid workspace image upload" },
            400
          );
        }
      }

      const workspace = await databases.createDocument(
        DATABASE_ID,
        WORKSPACES_ID,
        ID.unique(),
        {
          name,
          type: type || "STARTUP",
          userId: user.$id,
          imageUrl: uploadedImageUrl,
          inviteCode: generateSecureInviteCode(10, WORKSPACE_INVITE_ALPHABET),
        }
      );

      let ownerRoleId: string | undefined;
      try {
        const roles = await databases.listDocuments(DATABASE_ID, ROLES_ID, [
          Query.equal("workspaceId", workspace.$id),
          Query.equal("name", "Owner"),
        ]);
        if (roles.total > 0) {
          const firstRole = roles.documents[0] as { $id?: string; id?: string };
          ownerRoleId = firstRole.$id || firstRole.id;
        }
      } catch {
        // Fallback
      }

      await databases.createDocument<Member>(
        DATABASE_ID,
        MEMBERS_ID,
        ID.unique(),
        {
          userId: user.$id,
          workspaceId: workspace.$id,
          role: MemberRole.OWNER,
          ...(ownerRoleId ? { roleId: ownerRoleId } : {}),
        }
      );

      // Auto-create initial batch for COLLEGE workspaces if batchName provided
      if (type === "COLLEGE" && batchName) {
        try {
          const adminDatabases = getAdminDatabases("college:create-initial-batch");
          await adminDatabases.createDocument(
            DATABASE_ID,
            BATCHES_ID,
            ID.unique(),
            {
              workspace_id: workspace.$id || workspace.id,
              name: batchName,
              department: name,
              academic_year:
                academicYear ||
                `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`,
            }
          );
        } catch {
          // ignore batch creation failure if table not migrated
        }
      }

      return c.json({ data: workspace });
    }
  )
  .patch(
    "/:workspaceId",
    withWorkspaceAuth({ permission: "workspace:settings.edit", includeCollegePersona: false }),
    zValidator("form", updateWorkspaceSchema),
    async (c) => {
      const databases = c.get("databases");
      const storage = c.get("storage");
      const workspaceId = c.get("workspaceId");
      const { name, image, type } = c.req.valid("form");

      let uploadedImageUrl: string | undefined;

      if (image instanceof File) {
        try {
          const file = await storage.createFile(IMAGES_BUCKET_ID, ID.unique(), image);

          uploadedImageUrl = storage.getFileUrl(
            IMAGES_BUCKET_ID,
            file.$id || file.id
          );
        } catch (err) {
          return c.json(
            { error: err instanceof Error ? err.message : "Invalid workspace image upload" },
            400
          );
        }
      } else {
        uploadedImageUrl = image;
      }

      const workspace = await databases.updateDocument(
        DATABASE_ID,
        WORKSPACES_ID,
        workspaceId,
        {
          name,
          imageUrl: uploadedImageUrl,
          ...(type ? { type } : {}),
        }
      );

      return c.json({ data: workspace });
    }
  )
  .delete(
    "/:workspaceId",
    withWorkspaceAuth({ permission: "workspace:delete", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const workspaceId = c.get("workspaceId");

      // Cascade delete workspace entities
      try {
        const wsTasks = await databases.listDocuments<DocumentModel>(
          DATABASE_ID,
          TASKS_ID,
          [Query.equal("workspaceId", workspaceId)]
        );
        for (const t of wsTasks.documents) {
          await databases.deleteDocument(DATABASE_ID, TASKS_ID, t.id);
        }

        const wsSprints = await databases.listDocuments<DocumentModel>(
          DATABASE_ID,
          SPRINTS_ID,
          [Query.equal("workspaceId", workspaceId)]
        );
        for (const s of wsSprints.documents) {
          await databases.deleteDocument(DATABASE_ID, SPRINTS_ID, s.id);
        }

        const wsProjects = await databases.listDocuments<DocumentModel>(
          DATABASE_ID,
          PROJECTS_ID,
          [Query.equal("workspaceId", workspaceId)]
        );
        for (const p of wsProjects.documents) {
          await databases.deleteDocument(DATABASE_ID, PROJECTS_ID, p.id);
        }

        const wsMembers = await databases.listDocuments<DocumentModel>(
          DATABASE_ID,
          MEMBERS_ID,
          [Query.equal("workspaceId", workspaceId)]
        );
        for (const m of wsMembers.documents) {
          await databases.deleteDocument(DATABASE_ID, MEMBERS_ID, m.id);
        }
      } catch (err) {
        console.warn("Notice during workspace cascade cleanup:", err);
      }

      await databases.deleteDocument(DATABASE_ID, WORKSPACES_ID, workspaceId);

      return c.json({ data: { $id: workspaceId, id: workspaceId } });
    }
  )
  .post(
    "/:workspaceId/transfer-ownership",
    withWorkspaceAuth({ permission: "workspace:delete", includeCollegePersona: false }),
    zValidator("json", z.object({ targetMemberId: z.string() })),
    async (c) => {
      const databases = c.get("databases");
      const workspaceId = c.get("workspaceId");
      const currentMember = c.get("member");
      const { targetMemberId } = c.req.valid("json");

      const targetMember = await databases.getDocument<Member>(
        DATABASE_ID,
        MEMBERS_ID,
        targetMemberId
      );

      if (!targetMember || targetMember.workspaceId !== workspaceId) {
        return c.json({ error: "Target member not found in this workspace" }, 404);
      }

      const currentMemberId = currentMember.id;
      const targetId = targetMember.$id || targetMember.id;

      if (targetId === currentMemberId) {
        return c.json({ error: "Cannot transfer ownership to yourself" }, 400);
      }

      const adminDatabases = getAdminDatabases("workspaces:transfer-ownership");
      const rolesRes = await adminDatabases
        .listDocuments<{ id?: string; $id?: string; name: string; level: number; isSystem?: boolean }>(
          DATABASE_ID,
          ROLES_ID,
          [Query.equal("workspaceId", workspaceId)]
        )
        .catch(() => ({
          documents: [] as Array<{
            id?: string;
            $id?: string;
            name: string;
            level: number;
            isSystem?: boolean;
          }>,
        }));

      const ownerRole = rolesRes.documents.find(
        (r) => (r.isSystem && r.level === HIERARCHY_LEVELS.OWNER) || r.name.toLowerCase() === "owner"
      );
      const adminRole = rolesRes.documents.find(
        (r) => (r.isSystem && r.level === HIERARCHY_LEVELS.ADMIN) || r.name.toLowerCase() === "admin"
      );

      await adminDatabases.updateDocument(DATABASE_ID, WORKSPACES_ID, workspaceId, {
        userId: targetMember.userId,
      });

      await Promise.all([
        adminDatabases.updateDocument(DATABASE_ID, MEMBERS_ID, currentMemberId, {
          role: MemberRole.ADMIN,
          ...(adminRole ? { roleId: adminRole.$id || adminRole.id } : {}),
        }),
        adminDatabases.updateDocument(DATABASE_ID, MEMBERS_ID, targetId, {
          role: MemberRole.OWNER,
          ...(ownerRole ? { roleId: ownerRole.$id || ownerRole.id } : {}),
        }),
      ]);

      await logPermissionAudit(databases, {
        workspaceId,
        actorMemberId: currentMemberId,
        action: "ASSIGN",
        entityType: "MEMBER_ROLE",
        entityId: targetId,
        oldValues: { ownerMemberId: currentMemberId },
        newValues: { ownerMemberId: targetId, newOwnerUserId: targetMember.userId },
      });

      return c.json({ success: true, message: "Ownership transferred successfully" });
    }
  )
  .post(
    "/:workspaceId/reset-invite-code",
    withWorkspaceAuth({ permission: "workspace:invite_code.manage", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const workspaceId = c.get("workspaceId");

      const workspace = await databases.updateDocument(
        DATABASE_ID,
        WORKSPACES_ID,
        workspaceId,
        {
          inviteCode: generateSecureInviteCode(10, WORKSPACE_INVITE_ALPHABET),
        }
      );

      return c.json({ data: workspace });
    }
  )
  .post(
    "/:workspaceId/join",
    sessionMiddleware,
    zValidator("json", z.object({ code: z.string() })),
    async (c) => {
      const { workspaceId } = c.req.param();
      const { code } = c.req.valid("json");

      const databases = c.get("databases");
      const adminDatabases = getAdminDatabases("workspaces:join");
      const user = c.get("user");

      const member = await getMember({
        databases,
        workspaceId,
        userId: user.$id,
      });

      if (member) {
        return c.json({ error: "Already a member" }, 400);
      }

      const workspace = await adminDatabases.getDocument<Workspace>(
        DATABASE_ID,
        WORKSPACES_ID,
        workspaceId
      );

      if (workspace.inviteCode !== code) {
        return c.json({ error: "Invalid invite code" }, 400);
      }

      let assignedRole: MemberRole = MemberRole.VIEWER;
      let assignedRoleId: string | null = null;

      try {
        const matchingInvites = await adminDatabases.listDocuments<Record<string, unknown>>(
          DATABASE_ID,
          "invitations",
          [
            Query.equal("workspaceId", workspaceId),
            Query.equal("email", user.email?.toLowerCase() || ""),
            Query.equal("status", "pending"),
            Query.limit(1),
          ]
        );
        if (matchingInvites.total > 0) {
          const invite = matchingInvites.documents[0];
          const inviteRole = String(invite.role || "");
          if (
            inviteRole &&
            Object.values(MemberRole).includes(inviteRole as MemberRole) &&
            inviteRole !== MemberRole.OWNER
          ) {
            assignedRole = inviteRole as MemberRole;
          }
          if (invite.roleId && typeof invite.roleId === "string") {
            assignedRoleId = invite.roleId;
          }
          await adminDatabases.updateDocument(DATABASE_ID, "invitations", String(invite.id), {
            status: "accepted",
          });
        }
      } catch {
        // Fallback or table not yet migrated — stays VIEWER
      }

      await databases.createDocument(DATABASE_ID, MEMBERS_ID, ID.unique(), {
        workspaceId,
        userId: user.$id,
        role: assignedRole,
        ...(assignedRoleId ? { roleId: assignedRoleId } : {}),
      });

      return c.json({
        data: {
          $id: workspace.$id,
          id: workspace.id || workspace.$id,
          name: workspace.name,
          imageUrl: workspace.imageUrl,
        },
      });
    }
  )
  .get(
    "/:workspaceId/invites",
    withWorkspaceAuth({ permission: "invites:manage", includeCollegePersona: false }),
    async (c) => {
      const workspaceId = c.get("workspaceId");
      const adminDatabases = getAdminDatabases("workspaces:invites.list");

      try {
        const invites = await adminDatabases.listDocuments<{
          id: string;
          workspaceId: string;
          email: string;
          role: MemberRole;
          code: string;
          status: string;
          created_at: string;
        }>(DATABASE_ID, "invitations", [
          Query.equal("workspaceId", workspaceId),
          Query.equal("status", "pending"),
          Query.orderDesc("created_at"),
        ]);

        return c.json({ data: invites.documents });
      } catch {
        return c.json({
          data: [] as Array<{
            id: string;
            workspaceId: string;
            email: string;
            role: MemberRole;
            code: string;
            status: string;
            created_at: string;
          }>,
        });
      }
    }
  )
  .post(
    "/:workspaceId/invites",
    withWorkspaceAuth({ permission: "invites:manage", includeCollegePersona: false }),
    zValidator(
      "json",
      z.object({
        email: z.string().email(),
        role: z.nativeEnum(MemberRole).default(MemberRole.MEMBER),
      })
    ),
    async (c) => {
      const workspaceId = c.get("workspaceId");
      const workspace = c.get("workspace");
      const actorMember = c.get("member");
      const profile = c.get("permissionProfile");
      const { email, role } = c.req.valid("json");
      const adminDatabases = getAdminDatabases("workspaces:invites.create");

      if (role === MemberRole.OWNER) {
        return c.json(
          { error: "Cannot invite a member as OWNER. Use transfer ownership instead." },
          400
        );
      }

      if (!isProfileOwner(profile, workspace)) {
        const roleLevelMap: Record<MemberRole, number> = {
          [MemberRole.OWNER]: HIERARCHY_LEVELS.OWNER,
          [MemberRole.ADMIN]: HIERARCHY_LEVELS.ADMIN,
          [MemberRole.PROJECT_MANAGER]: HIERARCHY_LEVELS.PROJECT_MANAGER,
          [MemberRole.MEMBER]: HIERARCHY_LEVELS.MEMBER,
          [MemberRole.VIEWER]: HIERARCHY_LEVELS.VIEWER,
          [MemberRole.GUEST]: HIERARCHY_LEVELS.GUEST,
        };
        const targetLevel = roleLevelMap[role] ?? HIERARCHY_LEVELS.MEMBER;
        if (targetLevel <= profile.role.level) {
          return c.json(
            { error: "Cannot invite to a role at or above your own level" },
            403
          );
        }
      }

      const inviteCode = workspace.inviteCode;
      const inviteId = ID.unique();

      try {
        const newInvite = await adminDatabases.createDocument(
          DATABASE_ID,
          "invitations",
          inviteId,
          {
            workspaceId,
            email: email.toLowerCase().trim(),
            role,
            code: inviteCode,
            inviterId: actorMember.id,
            status: "pending",
          }
        );

        return c.json({ data: newInvite });
      } catch {
        return c.json({
          data: {
            $id: inviteId,
            id: inviteId,
            workspaceId,
            email: email.toLowerCase().trim(),
            role,
            code: inviteCode,
            status: "pending",
            created_at: new Date().toISOString(),
          },
        });
      }
    }
  )
  .delete(
    "/:workspaceId/invites/:inviteId",
    withWorkspaceAuth({ permission: "invites:manage", includeCollegePersona: false }),
    async (c) => {
      const workspaceId = c.get("workspaceId");
      const { inviteId } = c.req.param();
      const adminDatabases = getAdminDatabases("workspaces:invites.delete");

      const existingInvite = await adminDatabases
        .getDocument<{ workspaceId?: string }>(DATABASE_ID, "invitations", inviteId)
        .catch(() => null);

      if (!existingInvite || existingInvite.workspaceId !== workspaceId) {
        return c.json({ error: "Invite not found in this workspace" }, 404);
      }

      await adminDatabases.deleteDocument(DATABASE_ID, "invitations", inviteId);

      return c.json({ data: { id: inviteId } });
    }
  )
  .get(
    "/:workspaceId/analytics",
    withWorkspaceAuth({ permission: "reports:view", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const workspaceId = c.get("workspaceId");
      const member = c.get("member");

      const now = new Date();
      const thisMonthStart = startOfMonth(now);
      const thisMonthEnd = endOfMonth(now);
      const lastMonthStart = startOfMonth(subMonths(now, 1));
      const lastMonthEnd = endOfMonth(subMonths(now, 1));

      const [
        thisMonthTasks,
        lastMonthTasks,
        thisMonthAssignedTasks,
        lastMonthAssignedTasks,
        thisMonthIncompleteTasks,
        lastMonthIncompleteTasks,
        thisMonthCompletedTasks,
        lastMonthCompletedTasks,
        thisMonthOverdueTasks,
        lastMonthOverdueTasks,
      ] = await Promise.all([
        databases.listDocuments(DATABASE_ID, TASKS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.greaterThanEqual("$createdAt", thisMonthStart.toISOString()),
          Query.lessThanEqual("$createdAt", thisMonthEnd.toISOString()),
        ]),
        databases.listDocuments(DATABASE_ID, TASKS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.greaterThanEqual("$createdAt", lastMonthStart.toISOString()),
          Query.lessThanEqual("$createdAt", lastMonthEnd.toISOString()),
        ]),
        databases.listDocuments(DATABASE_ID, TASKS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.equal("assigneeId", member.id),
          Query.greaterThanEqual("$createdAt", thisMonthStart.toISOString()),
          Query.lessThanEqual("$createdAt", thisMonthEnd.toISOString()),
        ]),
        databases.listDocuments(DATABASE_ID, TASKS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.equal("assigneeId", member.id),
          Query.greaterThanEqual("$createdAt", lastMonthStart.toISOString()),
          Query.lessThanEqual("$createdAt", lastMonthEnd.toISOString()),
        ]),
        databases.listDocuments(DATABASE_ID, TASKS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.notEqual("status", TaskStatus.DONE),
          Query.greaterThanEqual("$createdAt", thisMonthStart.toISOString()),
          Query.lessThanEqual("$createdAt", thisMonthEnd.toISOString()),
        ]),
        databases.listDocuments(DATABASE_ID, TASKS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.notEqual("status", TaskStatus.DONE),
          Query.greaterThanEqual("$createdAt", lastMonthStart.toISOString()),
          Query.lessThanEqual("$createdAt", lastMonthEnd.toISOString()),
        ]),
        databases.listDocuments(DATABASE_ID, TASKS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.equal("status", TaskStatus.DONE),
          Query.greaterThanEqual("$createdAt", thisMonthStart.toISOString()),
          Query.lessThanEqual("$createdAt", thisMonthEnd.toISOString()),
        ]),
        databases.listDocuments(DATABASE_ID, TASKS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.equal("status", TaskStatus.DONE),
          Query.greaterThanEqual("$createdAt", lastMonthStart.toISOString()),
          Query.lessThanEqual("$createdAt", lastMonthEnd.toISOString()),
        ]),
        databases.listDocuments(DATABASE_ID, TASKS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.notEqual("status", TaskStatus.DONE),
          Query.lessThan("dueDate", now.toISOString()),
          Query.greaterThanEqual("$createdAt", thisMonthStart.toISOString()),
          Query.lessThanEqual("$createdAt", thisMonthEnd.toISOString()),
        ]),
        databases.listDocuments(DATABASE_ID, TASKS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.notEqual("status", TaskStatus.DONE),
          Query.lessThan("dueDate", now.toISOString()),
          Query.greaterThanEqual("$createdAt", lastMonthStart.toISOString()),
          Query.lessThanEqual("$createdAt", lastMonthEnd.toISOString()),
        ]),
      ]);

      const taskCount = thisMonthTasks.total;
      const taskDifference = taskCount - lastMonthTasks.total;
      const assignedTaskCount = thisMonthAssignedTasks.total;
      const assignedTaskDifference = assignedTaskCount - lastMonthAssignedTasks.total;
      const incompleteTaskCount = thisMonthIncompleteTasks.total;
      const incompleteTaskDifference = incompleteTaskCount - lastMonthIncompleteTasks.total;
      const completedTaskCount = thisMonthCompletedTasks.total;
      const completedTaskDifference = completedTaskCount - lastMonthCompletedTasks.total;
      const overdueTaskCount = thisMonthOverdueTasks.total;
      const overdueTaskDifference = overdueTaskCount - lastMonthOverdueTasks.total;

      return c.json({
        data: {
          taskCount,
          taskDifference,
          assignedTaskCount,
          assignedTaskDifference,
          completedTaskCount,
          completedTaskDifference,
          incompleteTaskCount,
          incompleteTaskDifference,
          overdueTaskCount,
          overdueTaskDifference,
        },
      });
    }
  );

export default app;
