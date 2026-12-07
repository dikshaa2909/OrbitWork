import "server-only";

import { Databases, ID, Query, getAdminDatabases, getSupabaseAdminClient } from "@/lib/supabase";
import {
  DATABASE_ID,
  MEMBERS_ID,
  PERMISSION_AUDIT_ID,
  PERMISSION_GRANTS_ID,
  PROJECT_MEMBERS_ID,
  ROLE_PERMISSIONS_ID,
  ROLES_ID,
  WORKSPACES_ID,
  ACADEMIC_TEAM_MEMBERS_ID,
  ACADEMIC_TEAMS_ID,
} from "@/config";
import { Member } from "@/features/members/types";
import { Workspace } from "@/features/workspaces/types";
import {
  MemberPermissionProfile,
  RoleData,
  PermissionGrantData,
  getEffectivePermissions,
} from "./engine";
import { HIERARCHY_LEVELS, SYSTEM_ROLE_TEMPLATES } from "./catalog";

export interface ResolvedWorkspaceMemberProfile {
  workspace: Workspace;
  member: Member & { id: string; $id: string; roleName: string };
  profile: MemberPermissionProfile;
  effectivePermissions: Record<string, boolean>;
}

/**
 * Loads the workspace, raw member record (public.members.id TEXT), complete permission profile,
 * and serialized effective permissions map in parallel.
 */
export async function resolveWorkspaceMemberProfile(
  databases: Databases,
  workspaceId: string,
  userId: string
): Promise<ResolvedWorkspaceMemberProfile | null> {
  const adminDb = getAdminDatabases("permissions:profile");

  // 1. Fetch member and workspace in parallel (using admin client to prevent RLS denial during permission checks)
  const [members, ws] = await Promise.all([
    adminDb
      .listDocuments<Member & { roleId?: string; reportsToId?: string | null }>(
        DATABASE_ID,
        MEMBERS_ID,
        [
          Query.equal("workspaceId", workspaceId),
          Query.equal("userId", userId),
          Query.limit(1),
        ]
      )
      .catch(() =>
        databases.listDocuments<Member & { roleId?: string; reportsToId?: string | null }>(
          DATABASE_ID,
          MEMBERS_ID,
          [
            Query.equal("workspaceId", workspaceId),
            Query.equal("userId", userId),
            Query.limit(1),
          ]
        )
      ),
    adminDb.getDocument<Workspace>(DATABASE_ID, WORKSPACES_ID, workspaceId).catch(() => null),
  ]);

  if (!ws || members.total === 0) {
    return null;
  }

  const rawMember = members.documents[0];
  const memberId = rawMember.id || rawMember.$id;
  const isWorkspaceOwner = ws.userId === userId;
  const isCollegeWorkspace = ws.type === "COLLEGE";
  let roleData: RoleData;

  // 2. Fetch role/permissions, team lead status, project overrides, and grants in parallel
  const [roleAndPerms, leadCheck, projectMemberDocs, grantDocs] = await Promise.all([
    rawMember.roleId
      ? Promise.all([
          adminDb
            .getDocument<RoleData & { $id: string }>(DATABASE_ID, ROLES_ID, rawMember.roleId)
            .catch(() => null),
          adminDb
            .listDocuments<{ permissionKey: string; allowed: boolean }>(
              DATABASE_ID,
              ROLE_PERMISSIONS_ID,
              [Query.equal("roleId", rawMember.roleId), Query.equal("allowed", true)]
            )
            .catch(() => ({ documents: [] as Array<{ permissionKey: string; allowed: boolean }> })),
        ])
      : Promise.resolve(null),
    isCollegeWorkspace
      ? Promise.all([
          adminDb
            .listDocuments<{ id: string }>(DATABASE_ID, ACADEMIC_TEAMS_ID, [
              Query.equal("lead_member_id", memberId),
              Query.limit(1),
            ])
            .catch(() => ({ total: 0, documents: [] as Array<{ id: string }> })),
          adminDb
            .listDocuments<{ team_id: string; role: string }>(
              DATABASE_ID,
              ACADEMIC_TEAM_MEMBERS_ID,
              [Query.equal("member_id", memberId), Query.equal("role", "LEAD"), Query.limit(1)]
            )
            .catch(() => ({ total: 0, documents: [] as Array<{ team_id: string; role: string }> })),
        ])
      : Promise.resolve(null),
    adminDb
      .listDocuments<{ projectId: string; roleId?: string | null }>(
        DATABASE_ID,
        PROJECT_MEMBERS_ID,
        [Query.equal("memberId", memberId)]
      )
      .catch(() => ({
        total: 0,
        documents: [] as Array<{ projectId: string; roleId?: string | null }>,
      })),
    adminDb
      .listDocuments<PermissionGrantData & { id?: string; $id?: string }>(
        DATABASE_ID,
        PERMISSION_GRANTS_ID,
        [Query.equal("memberId", memberId), Query.equal("revoked", false)]
      )
      .catch(() => ({
        total: 0,
        documents: [] as Array<PermissionGrantData & { id?: string; $id?: string }>,
      })),
  ]);

  if (roleAndPerms && roleAndPerms[0]) {
    const [roleDoc, permDocs] = roleAndPerms;
    const dbPermissions = permDocs.documents.map((p) => p.permissionKey);

    // Strictly honor DB-configured role_permissions so custom roles cannot spoof
    // system privileges by name/level and system role revocations are never overridden.
    roleData = {
      id: roleDoc.$id || roleDoc.id,
      name: roleDoc.name,
      level: roleDoc.level ?? HIERARCHY_LEVELS.MEMBER,
      isSystem: roleDoc.isSystem ?? false,
      color: roleDoc.color || "#6366f1",
      permissions: dbPermissions,
    };
  } else {
    const safeRoleKey =
      rawMember.role === "OWNER" && !isWorkspaceOwner ? "MEMBER" : rawMember.role;
    const fallbackTemplate =
      SYSTEM_ROLE_TEMPLATES[safeRoleKey] || SYSTEM_ROLE_TEMPLATES.MEMBER;
    roleData = {
      name: fallbackTemplate.name,
      level: fallbackTemplate.level,
      isSystem: fallbackTemplate.isSystem,
      color: fallbackTemplate.color,
      permissions: fallbackTemplate.permissions,
    };
  }

  // 2b. Academic Team Lead elevation (single source of truth: academic_teams.lead_member_id)
  if (leadCheck && roleData.level > HIERARCHY_LEVELS.TEAM_LEAD) {
    const [leadTeamsDoc, leadMemberDocs] = leadCheck;
    let isOfficialLead = leadTeamsDoc.total > 0;
    if (!isOfficialLead && leadMemberDocs.total > 0) {
      const candidateTeam = await adminDb
        .getDocument<{ lead_member_id?: string | null }>(
          DATABASE_ID,
          ACADEMIC_TEAMS_ID,
          leadMemberDocs.documents[0].team_id
        )
        .catch(() => null);
      isOfficialLead = !candidateTeam?.lead_member_id || candidateTeam.lead_member_id === memberId;
    }

    if (isOfficialLead) {
      const leadTemplate = SYSTEM_ROLE_TEMPLATES.TEAM_LEAD;
      const existingPerms = Array.isArray(roleData.permissions)
        ? roleData.permissions
        : Object.keys(roleData.permissions).filter(
            (k) => (roleData.permissions as Record<string, boolean>)[k]
          );
      roleData = {
        name: "Team Lead",
        level: HIERARCHY_LEVELS.TEAM_LEAD,
        isSystem: false,
        color: leadTemplate.color,
        permissions: Array.from(new Set([...existingPerms, ...leadTemplate.permissions])),
      };
    }
  }

  const projectOverrides: Record<string, RoleData> = {};
  if (projectMemberDocs.documents.length > 0) {
    await Promise.all(
      projectMemberDocs.documents.map(async (pm) => {
        if (!pm.roleId) return;
        try {
          const [overrideRole, overridePerms] = await Promise.all([
            databases.getDocument<RoleData & { $id: string }>(
              DATABASE_ID,
              ROLES_ID,
              pm.roleId
            ),
            databases.listDocuments<{ permissionKey: string; allowed: boolean }>(
              DATABASE_ID,
              ROLE_PERMISSIONS_ID,
              [Query.equal("roleId", pm.roleId), Query.equal("allowed", true)]
            ),
          ]);

          projectOverrides[pm.projectId] = {
            id: overrideRole.$id || overrideRole.id,
            name: overrideRole.name,
            level: overrideRole.level ?? HIERARCHY_LEVELS.MEMBER,
            isSystem: overrideRole.isSystem ?? false,
            color: overrideRole.color || "#6366f1",
            permissions: overridePerms.documents.map((p) => p.permissionKey),
          };
        } catch {
          // ignore override lookup failure
        }
      })
    );
  }

  const grants: PermissionGrantData[] = [];
  const now = new Date();
  for (const doc of grantDocs.documents) {
    if (doc.expiresAt && new Date(doc.expiresAt) <= now) continue;
    if (doc.usesRemaining !== undefined && doc.usesRemaining !== null && doc.usesRemaining <= 0)
      continue;
    grants.push({
      id: doc.$id || doc.id,
      permissionKey: doc.permissionKey,
      grantType: doc.grantType,
      resourceType: doc.resourceType,
      resourceId: doc.resourceId,
      expiresAt: doc.expiresAt,
      usesRemaining: doc.usesRemaining,
      revoked: doc.revoked,
    });
  }

  const profile: MemberPermissionProfile = {
    id: memberId,
    userId: rawMember.userId,
    workspaceId: rawMember.workspaceId,
    isWorkspaceOwner,
    roleId: rawMember.roleId,
    reportsToId: rawMember.reportsToId || null,
    role: roleData,
    projectOverrides,
    grants,
  };

  const member: Member & { id: string; $id: string; roleName: string } = {
    ...rawMember,
    id: memberId,
    $id: memberId,
    roleName: roleData.name || (rawMember.role as string),
  };

  return {
    workspace: ws,
    member,
    profile,
    effectivePermissions: getEffectivePermissions(profile),
  };
}

/**
 * Loads the complete permission profile for a member in a workspace.
 */
export async function getMemberPermissionProfile(
  databases: Databases,
  workspaceId: string,
  userId: string
): Promise<MemberPermissionProfile | null> {
  const resolved = await resolveWorkspaceMemberProfile(databases, workspaceId, userId);
  return resolved?.profile ?? null;
}

/**
 * Consumes a one-time grant use atomically via databases.rpc
 */
export async function consumeGrant(
  databases: Databases,
  grantId: string
): Promise<boolean> {
  try {
    return await databases.rpc<boolean>("consume_grant_use", {
      p_grant_id: grantId,
    });
  } catch (err) {
    console.error("Failed to consume grant use:", err);
    return false;
  }
}

/**
 * Audit log helper: Writes a record of any role/permission/member assignment changes.
 */
export async function logPermissionAudit(
  databases: Databases,
  params: {
    workspaceId: string;
    actorMemberId?: string | null;
    entityType: "ROLE" | "PERMISSION" | "MEMBER_ROLE" | "PROJECT_OVERRIDE" | "TEAM";
    entityId: string;
    action: "CREATE" | "UPDATE" | "DELETE" | "ASSIGN";
    oldValues?: Record<string, unknown> | null;
    newValues?: Record<string, unknown> | null;
  }
): Promise<void> {
  try {
    await databases.createDocument(
      DATABASE_ID,
      PERMISSION_AUDIT_ID,
      ID.unique(),
      {
        workspaceId: params.workspaceId,
        actorMemberId: params.actorMemberId || null,
        entityType: params.entityType,
        entityId: params.entityId,
        action: params.action,
        oldValues: params.oldValues ? JSON.stringify(params.oldValues) : null,
        newValues: params.newValues ? JSON.stringify(params.newValues) : null,
      }
    );
  } catch (err) {
    console.warn("Notice: permission audit logging skipped (table may not exist yet):", err);
  }
}

/**
 * Batch-hydrates member records (`name`, `email`) from `public.profiles` in a single query,
 * eliminating N+1 `auth.admin.getUserById()` HTTP loops across workspace endpoints.
 */
export async function hydrateWorkspaceMembers<
  T extends { userId: string; name?: string; email?: string }
>(members: T[]): Promise<Array<T & { name: string; email: string }>> {
  if (members.length === 0) return [];

  const userIds = Array.from(
    new Set(members.map((m) => m.userId).filter(Boolean))
  );

  const profileMap = new Map<string, { name: string; email: string }>();
  if (userIds.length > 0) {
    try {
      const { data: profileRows } = await getSupabaseAdminClient()
        .from("profiles")
        .select("id, name, email")
        .in("id", userIds);

      for (const row of (profileRows || []) as Array<{
        id: string;
        name?: string | null;
        email?: string | null;
      }>) {
        profileMap.set(row.id, {
          name: row.name || row.email || "Member",
          email: row.email || "",
        });
      }
    } catch {
      // Fallback to existing member fields
    }
  }

  return members.map((m) => {
    const prof = profileMap.get(m.userId);
    return {
      ...m,
      name: m.name || prof?.name || prof?.email || "Member",
      email: m.email || prof?.email || "",
    };
  });
}

export { verifyWorkspaceMemberId } from "@/lib/workspace-member";
