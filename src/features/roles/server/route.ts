import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";

import { ID, Query } from "@/lib/supabase";
import { withWorkspaceAuth } from "@/lib/auth-middleware";
import {
  DATABASE_ID,
  MEMBERS_ID,
  PERMISSION_AUDIT_ID,
  ROLE_PERMISSIONS_ID,
  ROLES_ID,
} from "@/config";
import {
  assertCanAssignRole,
  can,
  getEffectivePermissions,
  isProfileOwner,
} from "@/lib/permissions/engine";
import { hydrateWorkspaceMembers, logPermissionAudit } from "@/lib/permissions/server";
import { HIERARCHY_LEVELS } from "@/lib/permissions/catalog";
import {
  cloneRoleSchema,
  createRoleSchema,
  Role,
  updateRoleSchema,
} from "../types";

const app = new Hono()
  // 1. List all roles for workspace with member counts & permissions
  .get(
    "/",
    zValidator("query", z.object({ workspaceId: z.string() })),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const { workspaceId } = c.req.valid("query");

      // Fetch all roles for workspace
      let roles: Role[] = [];
      try {
        const rolesDocs = await databases.listDocuments<Role>(
          DATABASE_ID,
          ROLES_ID,
          [Query.equal("workspaceId", workspaceId), Query.orderAsc("level")]
        );

        // Fetch all role_permissions for workspace roles
        const roleIds = rolesDocs.documents.map((r) => r.id || (r.$id as string));
        const permsDocs =
          roleIds.length > 0
            ? await databases.listDocuments<{ roleId: string; permissionKey: string; allowed: boolean }>(
                DATABASE_ID,
                ROLE_PERMISSIONS_ID,
                [Query.contains("roleId", roleIds), Query.equal("allowed", true)]
              )
            : { documents: [] };

        // Fetch members to count per role
        const membersDocs = await databases.listDocuments<{ roleId?: string; role?: string }>(
          DATABASE_ID,
          MEMBERS_ID,
          [Query.equal("workspaceId", workspaceId)]
        );

        roles = rolesDocs.documents.map((r) => {
          const roleId = r.id || (r.$id as string);
          const rolePerms = permsDocs.documents
            .filter((p) => p.roleId === roleId)
            .map((p) => p.permissionKey);

          const memberCount = membersDocs.documents.filter(
            (m) => m.roleId === roleId || (m.role && m.role.toLowerCase() === r.name.toLowerCase())
          ).length;

          return {
            ...r,
            id: roleId,
            memberCount,
            permissions: rolePerms,
          };
        });
      } catch {
        // Table not migrated yet; fallback
        roles = [];
      }

      return c.json({ data: roles });
    }
  )

  // 2. Get current user's effective permissions (supports previewRoleId)
  .get(
    "/effective",
    zValidator(
      "query",
      z.object({
        workspaceId: z.string(),
        projectId: z.string().optional(),
        previewRoleId: z.string().optional(),
      })
    ),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const { workspaceId, projectId, previewRoleId } = c.req.valid("query");

      // If previewing as a role, only allow if actor is Admin or Owner
      if (previewRoleId && (profile.role.level <= HIERARCHY_LEVELS.ADMIN || profile.role.name.toLowerCase() === "owner")) {
        try {
          const previewRoleDoc = await databases.getDocument<Role>(DATABASE_ID, ROLES_ID, previewRoleId);
          if (previewRoleDoc.workspaceId !== workspaceId) {
            throw new Error("Cross-workspace preview forbidden");
          }
          const permsDocs = await databases.listDocuments<{ permissionKey: string; allowed: boolean }>(
            DATABASE_ID,
            ROLE_PERMISSIONS_ID,
            [Query.equal("roleId", previewRoleId), Query.equal("allowed", true)]
          );
          const previewPermissions: Record<string, boolean> = {};
          for (const p of permsDocs.documents) {
            previewPermissions[p.permissionKey] = true;
          }

          return c.json({
            data: {
              permissions: previewPermissions,
              role: {
                id: previewRoleDoc.id,
                name: previewRoleDoc.name,
                level: previewRoleDoc.level,
                color: previewRoleDoc.color,
                isSystem: previewRoleDoc.isSystem,
              },
              isPreview: true,
            },
          });
        } catch {
          // ignore error and proceed with real profile
        }
      }

      const effective = getEffectivePermissions(profile, projectId);

      return c.json({
        data: {
          permissions: effective,
          role: profile.role,
          isPreview: false,
        },
      });
    }
  )

  // 3. Create Custom Role
  .post(
    "/",
    zValidator("json", createRoleSchema),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const { workspaceId, name, description, color, level, permissions } = c.req.valid("json");

      // Check roles:manage permission and anti-escalation
      const isAllowed = can(profile, "roles:manage", {
        targetRoleLevel: level,
        requestedPermissions: permissions,
      });

      if (!isAllowed) {
        return c.json(
          {
            error:
              "Forbidden: you do not have permission to create this role or grant permissions you do not hold.",
          },
          403
        );
      }

      // Insert role
      const roleId = ID.unique();
      const role = await databases.createDocument<Role>(DATABASE_ID, ROLES_ID, roleId, {
        workspaceId,
        name,
        description: description || null,
        color: color || "#6366f1",
        isSystem: false,
        level: level || HIERARCHY_LEVELS.MEMBER,
      });

      // Insert permissions
      if (permissions && permissions.length > 0) {
        for (const permKey of permissions) {
          await databases.createDocument(DATABASE_ID, ROLE_PERMISSIONS_ID, ID.unique(), {
            roleId,
            permissionKey: permKey,
            allowed: true,
          });
        }
      }

      // Audit log
      await logPermissionAudit(databases, {
        workspaceId,
        actorMemberId: profile.id,
        entityType: "ROLE",
        entityId: roleId,
        action: "CREATE",
        newValues: { name, level, permissionsCount: permissions.length },
      });

      return c.json({ data: { ...role, id: roleId, permissions } });
    }
  )

  // 4. Update Role Details & Permissions
  .patch(
    "/:roleId",
    zValidator("json", updateRoleSchema),
    withWorkspaceAuth({ resource: "role", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const existingRole = c.get("resolvedResource") as Role;
      const { roleId } = c.req.param();
      const { name, description, color, level, permissions } = c.req.valid("json");

      // Cannot modify Owner role unless actor is Owner
      if (existingRole.level === HIERARCHY_LEVELS.OWNER && !isProfileOwner(profile, c.get("workspace"))) {
        return c.json({ error: "Forbidden: only the workspace owner can modify the Owner role" }, 403);
      }

      // Anti-escalation check for both existing role level and incoming level
      const effectiveTargetLevel =
        level !== undefined && !existingRole.isSystem
          ? Math.min(existingRole.level, level)
          : existingRole.level;

      const levelCheck = assertCanAssignRole(profile, effectiveTargetLevel, c.get("workspace"));
      if (!levelCheck.allowed) {
        return c.json({ error: levelCheck.reason || "Forbidden: privilege escalation prevented" }, 403);
      }

      const isAllowed = can(profile, "roles:manage", {
        targetRoleLevel: effectiveTargetLevel,
        requestedPermissions: permissions,
      });

      if (!isAllowed) {
        return c.json({ error: "Forbidden: privilege escalation prevented" }, 403);
      }

      const updates: Record<string, unknown> = {};
      if (name !== undefined) updates.name = name;
      if (description !== undefined) updates.description = description;
      if (color !== undefined) updates.color = color;
      if (level !== undefined && !existingRole.isSystem) updates.level = level;

      const updatedRole = await databases.updateDocument<Role>(
        DATABASE_ID,
        ROLES_ID,
        roleId,
        updates
      );

      // If permissions are updated, sync role_permissions table
      if (permissions !== undefined) {
        // Delete existing permissions for role
        const oldPermsDocs = await databases.listDocuments<{ $id: string; permissionKey: string }>(
          DATABASE_ID,
          ROLE_PERMISSIONS_ID,
          [Query.equal("roleId", roleId)]
        );
        for (const p of oldPermsDocs.documents) {
          await databases.deleteDocument(DATABASE_ID, ROLE_PERMISSIONS_ID, p.$id);
        }

        // Insert new permissions
        for (const permKey of permissions) {
          await databases.createDocument(DATABASE_ID, ROLE_PERMISSIONS_ID, ID.unique(), {
            roleId,
            permissionKey: permKey,
            allowed: true,
          });
        }
      }

      // Audit log
      await logPermissionAudit(databases, {
        workspaceId: existingRole.workspaceId,
        actorMemberId: profile.id,
        entityType: "ROLE",
        entityId: roleId,
        action: "UPDATE",
        oldValues: { name: existingRole.name, level: existingRole.level },
        newValues: { name: updates.name || existingRole.name, permissionsCount: permissions?.length },
      });

      return c.json({ data: updatedRole });
    }
  )

  // 5. Delete Custom Role (requires member reassignment if members exist)
  .delete(
    "/:roleId",
    zValidator("query", z.object({ reassignToRoleId: z.string().optional() })),
    withWorkspaceAuth({ resource: "role", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const existingRole = c.get("resolvedResource") as Role;
      const { roleId } = c.req.param();
      const { reassignToRoleId } = c.req.valid("query");

      // System roles cannot be deleted
      if (existingRole.isSystem) {
        return c.json({ error: "System roles cannot be deleted" }, 400);
      }

      const isAllowed = can(profile, "roles:manage", {
        targetRoleLevel: existingRole.level,
      });

      if (!isAllowed) {
        return c.json({ error: "Forbidden: cannot delete a role at or above your level" }, 403);
      }

      // Check assigned members
      const assignedMembers = await databases.listDocuments<{ $id: string }>(
        DATABASE_ID,
        MEMBERS_ID,
        [Query.equal("roleId", roleId)]
      );

      if (assignedMembers.total > 0) {
        if (!reassignToRoleId) {
          return c.json(
            {
              error: `Role has ${assignedMembers.total} member(s). Please specify a replacement role (reassignToRoleId).`,
            },
            400
          );
        }

        const replacementRole = await databases
          .getDocument<Role>(DATABASE_ID, ROLES_ID, reassignToRoleId)
          .catch(() => null);
        if (!replacementRole || replacementRole.workspaceId !== existingRole.workspaceId) {
          return c.json({ error: "Replacement role does not belong to this workspace" }, 400);
        }

        // Reassign members
        for (const m of assignedMembers.documents) {
          await databases.updateDocument(DATABASE_ID, MEMBERS_ID, m.$id, {
            roleId: reassignToRoleId,
          });
        }
      }

      // Delete role permissions
      const permsDocs = await databases.listDocuments<{ $id: string }>(
        DATABASE_ID,
        ROLE_PERMISSIONS_ID,
        [Query.equal("roleId", roleId)]
      );
      for (const p of permsDocs.documents) {
        await databases.deleteDocument(DATABASE_ID, ROLE_PERMISSIONS_ID, p.$id);
      }

      // Delete role
      await databases.deleteDocument(DATABASE_ID, ROLES_ID, roleId);

      // Audit log
      await logPermissionAudit(databases, {
        workspaceId: existingRole.workspaceId,
        actorMemberId: profile.id,
        entityType: "ROLE",
        entityId: roleId,
        action: "DELETE",
        oldValues: { name: existingRole.name },
      });

      return c.json({ data: { id: roleId } });
    }
  )

  // 6. Clone Role
  .post(
    "/:roleId/clone",
    zValidator("json", cloneRoleSchema),
    withWorkspaceAuth({ resource: "role", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const existingRole = c.get("resolvedResource") as Role;
      const { roleId } = c.req.param();
      const { name } = c.req.valid("json");

      const permsDocs = await databases.listDocuments<{ permissionKey: string; allowed: boolean }>(
        DATABASE_ID,
        ROLE_PERMISSIONS_ID,
        [Query.equal("roleId", roleId), Query.equal("allowed", true)]
      );
      const sourcePermKeys = permsDocs.documents.map((p) => p.permissionKey);
      const clonedLevel = Math.max(existingRole.level, HIERARCHY_LEVELS.PROJECT_MANAGER);

      const levelCheck = assertCanAssignRole(profile, clonedLevel, c.get("workspace"));
      if (!levelCheck.allowed || (!isProfileOwner(profile, c.get("workspace")) && existingRole.level <= profile.role.level)) {
        return c.json({ error: "Forbidden: cannot clone a role at or above your privilege level" }, 403);
      }

      if (
        !can(profile, "roles:manage", {
          targetRoleLevel: clonedLevel,
          requestedPermissions: sourcePermKeys,
        })
      ) {
        return c.json({ error: "Forbidden: cannot clone permissions you do not hold" }, 403);
      }

      const newRoleId = ID.unique();
      const newRole = await databases.createDocument<Role>(DATABASE_ID, ROLES_ID, newRoleId, {
        workspaceId: existingRole.workspaceId,
        name,
        description: `Copy of ${existingRole.name}`,
        color: existingRole.color || "#6366f1",
        isSystem: false,
        level: clonedLevel,
      });

      for (const permKey of sourcePermKeys) {
        await databases.createDocument(DATABASE_ID, ROLE_PERMISSIONS_ID, ID.unique(), {
          roleId: newRoleId,
          permissionKey: permKey,
          allowed: true,
        });
      }

      return c.json({ data: newRole });
    }
  )

  // 7. Audit Log History
  .get(
    "/audit",
    zValidator("query", z.object({ workspaceId: z.string(), limit: z.string().optional() })),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const { workspaceId, limit } = c.req.valid("query");

      if (!can(profile, "audit:view")) {
        return c.json({ error: "Forbidden: requires audit:view permission" }, 403);
      }

      try {
        const parsedLimit = Math.min(Math.max(parseInt(limit || "50", 10) || 50, 1), 100);
        const auditDocs = await databases.listDocuments(
          DATABASE_ID,
          PERMISSION_AUDIT_ID,
          [
            Query.equal("workspaceId", workspaceId),
            Query.orderDesc("created_at"),
            Query.limit(parsedLimit),
          ]
        );

        const actorIds = Array.from(
          new Set(
            auditDocs.documents
              .map((d: Record<string, unknown>) => d.actorMemberId as string | undefined)
              .filter((id): id is string => Boolean(id))
          )
        );

        const actorMap = new Map<string, { name: string; email: string }>();
        if (actorIds.length > 0) {
          const memberDocs = await databases.listDocuments<{ id?: string; $id?: string; userId: string }>(
            DATABASE_ID,
            MEMBERS_ID,
            [Query.equal("workspaceId", workspaceId), Query.contains("id", actorIds)]
          );
          const hydratedActors = await hydrateWorkspaceMembers(memberDocs.documents);
          for (const actor of hydratedActors) {
            const aId = actor.$id || actor.id;
            if (aId) {
              actorMap.set(aId, { name: actor.name, email: actor.email });
            }
          }
        }

        const populated = auditDocs.documents.map((doc: Record<string, unknown>) => {
          const info = doc.actorMemberId
            ? actorMap.get(doc.actorMemberId as string)
            : undefined;
          return {
            ...doc,
            actorName: info?.name || "System",
            actorEmail: info?.email || "",
          };
        });

        return c.json({ data: populated });
      } catch {
        return c.json({ data: [] });
      }
    }
  );

export default app;
