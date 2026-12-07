import "server-only";

import type { Context } from "hono";
import { createMiddleware } from "hono/factory";

import {
  ACADEMIC_TEAM_MEMBERS_ID,
  ACADEMIC_TEAMS_ID,
  ACCESS_REQUESTS_ID,
  BATCHES_ID,
  CHANNEL_MEMBERS_ID,
  CHANNELS_ID,
  DATABASE_ID,
  INVITE_LINKS_ID,
  MEMBERS_ID,
  MILESTONES_ID,
  PROJECTS_ID,
  ROLES_ID,
  SPRINTS_ID,
  SUBMISSIONS_ID,
  TASKS_ID,
  TEAM_GUIDES_ID,
  TEAMS_ID,
} from "@/config";
import type { Batch, AcademicTeam, Milestone, Submission } from "@/features/college/types";
import type { Member } from "@/features/members/types";
import type { Task } from "@/features/tasks/types";
import type { Workspace } from "@/features/workspaces/types";
import { resolveCollegePersona, type CollegePersonaData } from "@/lib/college/persona";
import {
  can,
  findMatchingOneTimeGrant,
  type MemberPermissionProfile,
  type PermissionContext,
  type RoleData,
} from "@/lib/permissions/engine";
import {
  consumeGrant,
  getMemberPermissionProfile,
  resolveWorkspaceMemberProfile,
} from "@/lib/permissions/server";
import { attachSessionToContext, type SessionVariables } from "@/lib/session-middleware";
import type { Databases } from "@/lib/supabase";
import { getAdminDatabases, Query } from "@/lib/supabase";

export type WorkspaceMemberContext = Member & {
  id: string;
  $id: string;
  roleName: string;
};

export interface WorkspacePermissionsContext {
  role: RoleData;
  effective: Record<string, boolean>;
  can: (permissionKey: string, context?: PermissionContext) => boolean;
}

export type WorkspaceResourceType =
  | "workspace"
  | "batch"
  | "team"
  | "milestone"
  | "submission"
  | "task"
  | "member"
  | "project"
  | "sprint"
  | "role"
  | "org_team"
  | "invite_link"
  | "access_request"
  | "channel";

export type WorkspaceAuthVars = {
  Variables: SessionVariables & {
    workspaceId: string;
    workspace: Workspace;
    member: WorkspaceMemberContext;
    permissionProfile: MemberPermissionProfile;
    permissions: WorkspacePermissionsContext;
    collegePersona: CollegePersonaData | null;
    resolvedResource?: unknown;
  };
};

export interface WithWorkspaceAuthOptions {
  /** Custom workspaceId extractor (takes precedence over default/resource extraction) */
  resolveWorkspaceId?: (c: Context<WorkspaceAuthVars>) => Promise<string | null | undefined> | string | null | undefined;
  /** Resolve workspaceId automatically from a nested route resource param */
  resource?: WorkspaceResourceType;
  /** Optional single permission key (or list where ANY match grants access) */
  permission?: string | string[];
  /** Optional context builder passed to `can(profile, key, ctx)` */
  getPermissionContext?: (c: Context<WorkspaceAuthVars>) => PermissionContext | undefined;
  /** Optional custom authorization predicate after member/permissions/collegePersona resolve */
  authorize?: (ctx: {
    c: Context<WorkspaceAuthVars>;
    workspace: Workspace;
    member: WorkspaceMemberContext;
    permissions: WorkspacePermissionsContext;
    profile: MemberPermissionProfile;
    collegePersona: CollegePersonaData | null;
  }) => Promise<boolean | Response> | boolean | Response;
  /**
   * Controls whether `collegePersona` is attached:
   * - `"auto"` (default): resolves in parallel when `workspace.type === "COLLEGE"`
   * - `true`: always resolves
   * - `false`: skips resolution and sets `null`
   */
  includeCollegePersona?: boolean | "auto";
}

async function resolveWorkspaceFromResource(
  resource: WorkspaceResourceType,
  c: Context<WorkspaceAuthVars>
): Promise<{ workspaceId?: string; resourceRecord?: unknown; errorResponse?: Response }> {
  const adminDatabases = getAdminDatabases(`auth:resolve-${resource}`);

  if (resource === "batch") {
    const batchId = c.req.param("batchId");
    if (!batchId) return { errorResponse: c.json({ error: "Missing batchId" }, 400) };
    const batch = await adminDatabases
      .getDocument<Batch>(DATABASE_ID, BATCHES_ID, batchId)
      .catch(() => null);
    if (!batch) return { errorResponse: c.json({ error: "Batch not found" }, 404) };
    return { workspaceId: batch.workspace_id, resourceRecord: batch };
  }

  if (resource === "team") {
    const teamId = c.req.param("teamId");
    if (!teamId) return { errorResponse: c.json({ error: "Missing teamId" }, 400) };
    const team = await adminDatabases
      .getDocument<AcademicTeam>(DATABASE_ID, ACADEMIC_TEAMS_ID, teamId)
      .catch(() => null);
    if (!team) return { errorResponse: c.json({ error: "Team not found" }, 404) };
    const batch = await adminDatabases
      .getDocument<Batch>(DATABASE_ID, BATCHES_ID, team.batch_id)
      .catch(() => null);
    if (!batch) return { errorResponse: c.json({ error: "Batch not found" }, 404) };
    return { workspaceId: batch.workspace_id, resourceRecord: { team, batch } };
  }

  if (resource === "milestone") {
    const milestoneId = c.req.param("milestoneId");
    if (!milestoneId) return { errorResponse: c.json({ error: "Missing milestoneId" }, 400) };
    const milestone = await adminDatabases
      .getDocument<Milestone>(DATABASE_ID, MILESTONES_ID, milestoneId)
      .catch(() => null);
    if (!milestone) return { errorResponse: c.json({ error: "Milestone not found" }, 404) };
    const batch = await adminDatabases
      .getDocument<Batch>(DATABASE_ID, BATCHES_ID, milestone.batch_id)
      .catch(() => null);
    if (!batch) return { errorResponse: c.json({ error: "Batch not found" }, 404) };
    return { workspaceId: batch.workspace_id, resourceRecord: { milestone, batch } };
  }

  if (resource === "submission") {
    const submissionId = c.req.param("submissionId");
    if (!submissionId) return { errorResponse: c.json({ error: "Missing submissionId" }, 400) };
    const submission = await adminDatabases
      .getDocument<Submission>(DATABASE_ID, SUBMISSIONS_ID, submissionId)
      .catch(() => null);
    if (!submission) return { errorResponse: c.json({ error: "Submission not found" }, 404) };
    const milestone = await adminDatabases
      .getDocument<Milestone>(DATABASE_ID, MILESTONES_ID, submission.milestone_id)
      .catch(() => null);
    if (!milestone) return { errorResponse: c.json({ error: "Milestone not found" }, 404) };
    const batch = await adminDatabases
      .getDocument<Batch>(DATABASE_ID, BATCHES_ID, milestone.batch_id)
      .catch(() => null);
    if (!batch) return { errorResponse: c.json({ error: "Batch not found" }, 404) };
    return { workspaceId: batch.workspace_id, resourceRecord: { submission, milestone, batch } };
  }

  if (resource === "task") {
    const taskId = c.req.param("taskId");
    if (!taskId) return { errorResponse: c.json({ error: "Missing taskId" }, 400) };
    const task = await adminDatabases
      .getDocument<Task>(DATABASE_ID, TASKS_ID, taskId)
      .catch(() => null);
    if (!task) return { errorResponse: c.json({ error: "Task not found" }, 404) };
    return { workspaceId: task.workspaceId, resourceRecord: task };
  }

  if (resource === "member") {
    const memberId = c.req.param("memberId");
    if (!memberId) return { errorResponse: c.json({ error: "Missing memberId" }, 400) };
    const targetMember = await adminDatabases
      .getDocument<Member>(DATABASE_ID, MEMBERS_ID, memberId)
      .catch(() => null);
    if (!targetMember) return { errorResponse: c.json({ error: "Member not found" }, 404) };
    return { workspaceId: targetMember.workspaceId, resourceRecord: targetMember };
  }

  const singleTableResourceMap: Record<
    string,
    { paramKey: string; table: string; workspaceField: string; label: string }
  > = {
    project: { paramKey: "projectId", table: PROJECTS_ID, workspaceField: "workspaceId", label: "Project" },
    sprint: { paramKey: "sprintId", table: SPRINTS_ID, workspaceField: "workspaceId", label: "Sprint" },
    role: { paramKey: "roleId", table: ROLES_ID, workspaceField: "workspaceId", label: "Role" },
    org_team: { paramKey: "teamId", table: TEAMS_ID, workspaceField: "workspaceId", label: "Team" },
    invite_link: { paramKey: "linkId", table: INVITE_LINKS_ID, workspaceField: "workspaceId", label: "Invite link" },
    access_request: { paramKey: "requestId", table: ACCESS_REQUESTS_ID, workspaceField: "workspaceId", label: "Access request" },
    channel: { paramKey: "channelId", table: CHANNELS_ID, workspaceField: "workspace_id", label: "Channel" },
  };

  const mapping = singleTableResourceMap[resource];
  if (mapping) {
    const resourceId = c.req.param(mapping.paramKey);
    if (!resourceId) {
      return { errorResponse: c.json({ error: `Missing ${mapping.paramKey}` }, 400) };
    }
    const doc = await adminDatabases
      .getDocument<Record<string, unknown>>(DATABASE_ID, mapping.table, resourceId)
      .catch(() => null);
    if (!doc) {
      return { errorResponse: c.json({ error: `${mapping.label} not found` }, 404) };
    }
    return { workspaceId: doc[mapping.workspaceField] as string, resourceRecord: doc };
  }

  return {};
}

async function extractWorkspaceId(
  c: Context<WorkspaceAuthVars>,
  options?: WithWorkspaceAuthOptions
): Promise<{ workspaceId?: string; resourceRecord?: unknown; errorResponse?: Response }> {
  if (options?.resolveWorkspaceId) {
    const customId = await options.resolveWorkspaceId(c);
    return { workspaceId: customId || undefined };
  }

  if (options?.resource && options.resource !== "workspace") {
    return resolveWorkspaceFromResource(options.resource, c);
  }

  const paramId = c.req.param("workspaceId");
  if (paramId) return { workspaceId: paramId };

  const queryId = c.req.query("workspaceId");
  if (queryId) return { workspaceId: queryId };

  try {
    const validQuery = (c.req.valid as unknown as (t: string) => Record<string, unknown>)("query");
    if (typeof validQuery?.workspaceId === "string" && validQuery.workspaceId) {
      return { workspaceId: validQuery.workspaceId };
    }
  } catch {
    // Ignore when zValidator("query") did not run
  }

  try {
    const validJson = (c.req.valid as unknown as (t: string) => Record<string, unknown>)("json");
    if (typeof validJson?.workspaceId === "string" && validJson.workspaceId) {
      return { workspaceId: validJson.workspaceId };
    }
  } catch {
    // Ignore when zValidator("json") did not run
  }

  const contentType = c.req.header("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      const body = (await c.req.raw.clone().json()) as { workspaceId?: string } | null;
      if (body?.workspaceId) return { workspaceId: body.workspaceId };
    } catch {
      // Ignore malformed JSON
    }
  }

  return {};
}

/**
 * Unified Hono workspace authentication, membership, permissions, and college persona middleware.
 * Consolidates cookie session verification, `public.members` resolution (`member.id` TEXT),
 * RBAC engine evaluation (`permissions`), and academic persona (`collegePersona`) into one step.
 */
export const withWorkspaceAuth = (options?: WithWorkspaceAuthOptions) =>
  createMiddleware<WorkspaceAuthVars>(async (c, next) => {
    // 1. Validate Supabase session cookie and attach session clients + user
    const authError = await attachSessionToContext(c as never);
    if (authError) {
      return authError;
    }

    const databases = c.get("databases");
    const user = c.get("user");

    // 2. Resolve workspaceId (directly from request or via parent resource)
    const { workspaceId, resourceRecord, errorResponse } = await extractWorkspaceId(c, options);
    if (errorResponse) {
      return errorResponse;
    }
    if (!workspaceId) {
      return c.json({ error: "Missing workspaceId" }, 400);
    }

    // 3. Resolve workspace, member (public.members.id TEXT), permissionProfile & effectivePermissions
    const resolved = await resolveWorkspaceMemberProfile(databases, workspaceId, user.$id);
    if (!resolved) {
      return c.json(
        { error: "Unauthorized: you are not a member of this workspace" },
        401
      );
    }

    const consumedGrantIds = new Set<string>();
    const adminDbForGrants = getAdminDatabases("permissions:consume-grant");

    const permissionsContext: WorkspacePermissionsContext = {
      role: resolved.profile.role,
      effective: resolved.effectivePermissions,
      can: (permissionKey: string, ctx?: PermissionContext) => {
        const matchedGrant = findMatchingOneTimeGrant(
          resolved.profile,
          permissionKey,
          ctx
        );
        const allowed = can(resolved.profile, permissionKey, ctx);
        if (allowed && matchedGrant?.id && !consumedGrantIds.has(matchedGrant.id)) {
          consumedGrantIds.add(matchedGrant.id);
          matchedGrant.usesRemaining = Math.max(0, (matchedGrant.usesRemaining ?? 1) - 1);
          void consumeGrant(adminDbForGrants, matchedGrant.id);
        }
        return allowed;
      },
    };

    // 4. Resolve collegePersona when workspace is COLLEGE (or explicitly requested)
    const shouldResolvePersona =
      options?.includeCollegePersona === true ||
      (options?.includeCollegePersona !== false && resolved.workspace.type === "COLLEGE");

    const collegePersona = shouldResolvePersona
      ? await resolveCollegePersona(resolved.profile, user.$id)
      : null;

    // 5. Optional declarative permission check (synchronously consumes ONE_TIME grants before next())
    if (options?.permission) {
      const keys = Array.isArray(options.permission) ? options.permission : [options.permission];
      const permCtx = options.getPermissionContext ? options.getPermissionContext(c) : undefined;
      const matchedKey = keys.find((k) => can(resolved.profile, k, permCtx));
      if (!matchedKey) {
        return deny(c, keys[0]);
      }
      const oneTimeGrant = findMatchingOneTimeGrant(resolved.profile, matchedKey, permCtx);
      if (oneTimeGrant?.id && !consumedGrantIds.has(oneTimeGrant.id)) {
        const consumed = await consumeGrant(adminDbForGrants, oneTimeGrant.id);
        if (!consumed) {
          return deny(c, matchedKey);
        }
        consumedGrantIds.add(oneTimeGrant.id);
        oneTimeGrant.usesRemaining = Math.max(0, (oneTimeGrant.usesRemaining ?? 1) - 1);
      }
    }

    // 6. Optional custom authorization check
    if (options?.authorize) {
      const authDecision = await options.authorize({
        c,
        workspace: resolved.workspace,
        member: resolved.member,
        permissions: permissionsContext,
        profile: resolved.profile,
        collegePersona,
      });
      if (authDecision instanceof Response) {
        return authDecision;
      }
      if (!authDecision) {
        return c.json({ error: "Forbidden: insufficient permissions" }, 403);
      }
    }

    // 7. Attach unified context variables
    c.set("workspaceId", workspaceId);
    c.set("workspace", resolved.workspace);
    c.set("member", resolved.member);
    c.set("permissionProfile", resolved.profile);
    c.set("permissions", permissionsContext);
    c.set("collegePersona", collegePersona);
    if (resourceRecord !== undefined) {
      c.set("resolvedResource", resourceRecord);
    }

    await next();
  });

export function deny(c: Context, keyOrMessage?: string) {
  const isPermissionKey = Boolean(keyOrMessage && keyOrMessage.includes(":"));
  return c.json(
    {
      error: isPermissionKey
        ? `Forbidden: '${keyOrMessage}' permission required`
        : keyOrMessage || "Forbidden: insufficient permissions",
      ...(isPermissionKey ? { requiredPermission: keyOrMessage } : {}),
      canRequest: true,
    },
    403
  );
}

export interface ChannelRecord {
  id: string;
  workspace_id: string;
  type: "DM" | "WORKSPACE" | "PROJECT" | "TEAM" | "PRIVATE";
  team_id?: string | null;
  project_id?: string | null;
  is_archived?: boolean;
}

/**
 * Verifies that `(userId, memberId)` is authorized to access `channelId`:
 * - `DM` / `PRIVATE`: requires explicit membership in `channel_members`.
 * - `team_id` academic channels: requires `channel_members`, `team_guides`, or `academic_team_members`.
 * - `PROJECT`: requires `channel_members`, or read-only `chat:channels.view_all` when `mode === "read"`.
 * - `WORKSPACE`: requires workspace membership.
 */
export async function assertChannelAccess(
  databases: Databases,
  channelId: string,
  userId: string,
  memberId?: string,
  options?: { profile?: MemberPermissionProfile; mode?: "read" | "write" }
): Promise<
  | { allowed: true; channel: ChannelRecord; isMember: boolean }
  | { allowed: false; status: 401 | 403 | 404; error: string }
> {
  const adminDatabases = getAdminDatabases("chat:assert-channel-access");
  const channel = await adminDatabases
    .getDocument<ChannelRecord>(DATABASE_ID, CHANNELS_ID, channelId)
    .catch(() => null);

  if (!channel) {
    return { allowed: false, status: 404, error: "Channel not found" };
  }

  let effectiveMemberId = memberId;
  if (!effectiveMemberId) {
    const wsMembers = await adminDatabases
      .listDocuments<Member>(DATABASE_ID, MEMBERS_ID, [
        Query.equal("workspaceId", channel.workspace_id),
        Query.equal("userId", userId),
        Query.limit(1),
      ])
      .catch(() => ({ total: 0, documents: [] as Member[] }));
    if (wsMembers.documents.length === 0) {
      return { allowed: false, status: 401, error: "Unauthorized" };
    }
    effectiveMemberId = wsMembers.documents[0].$id || wsMembers.documents[0].id;
  }

  const membership = await adminDatabases
    .listDocuments<{ id?: string }>(DATABASE_ID, CHANNEL_MEMBERS_ID, [
      Query.equal("channel_id", channelId),
      Query.equal("member_id", userId),
      Query.limit(1),
    ])
    .catch(() => ({ documents: [] as Array<{ id?: string }> }));

  const isMember = membership.documents.length > 0;
  if (isMember) {
    return { allowed: true, channel, isMember: true };
  }

  if (channel.type === "DM") {
    return {
      allowed: false,
      status: 403,
      error: "Forbidden: Not a participant of this direct message",
    };
  }

  if (channel.team_id) {
    const candidateIds = effectiveMemberId ? [effectiveMemberId, userId] : [userId];
    const [guideRows, teamMemberRows] = await Promise.all([
      adminDatabases
        .listDocuments<{ id?: string }>(DATABASE_ID, TEAM_GUIDES_ID, [
          Query.equal("team_id", channel.team_id),
          Query.contains("guide_member_id", candidateIds),
          Query.limit(1),
        ])
        .catch(() => ({ documents: [] as Array<{ id?: string }> })),
      adminDatabases
        .listDocuments<{ id?: string }>(DATABASE_ID, ACADEMIC_TEAM_MEMBERS_ID, [
          Query.equal("team_id", channel.team_id),
          Query.contains("member_id", candidateIds),
          Query.limit(1),
        ])
        .catch(() => ({ documents: [] as Array<{ id?: string }> })),
    ]);

    if (guideRows.documents.length > 0 || teamMemberRows.documents.length > 0) {
      return { allowed: true, channel, isMember: true };
    }

    return {
      allowed: false,
      status: 403,
      error: "Forbidden: Academic team channels are restricted to group students and assigned faculty guide",
    };
  }

  if (channel.type === "WORKSPACE") {
    return { allowed: true, channel, isMember: false };
  }

  if (
    channel.type === "PROJECT" &&
    options?.mode === "read" &&
    options.profile &&
    can(options.profile, "chat:channels.view_all")
  ) {
    return { allowed: true, channel, isMember: false };
  }

  void databases;
  return {
    allowed: false,
    status: 403,
    error: "Forbidden: Not a member of this channel",
  };
}

/**
 * Verifies that `candidateMemberId` is a valid `public.members.id` (TEXT) record
 * belonging to `workspaceId` (blocks cross-workspace member IDOR and raw auth.users UUID FKs).
 */
export async function verifyWorkspaceMemberId(
  databases: Databases,
  workspaceId: string,
  candidateMemberId: string
): Promise<Member | null> {
  if (!candidateMemberId) return null;
  const target = await databases
    .getDocument<Member>(DATABASE_ID, MEMBERS_ID, candidateMemberId)
    .catch(() => null);
  if (!target || target.workspaceId !== workspaceId) {
    return null;
  }
  return target;
}

// ---------------------------------------------------------------------------
// Legacy compatibility exports (backed by the same permission profile loader)
// ---------------------------------------------------------------------------
type LegacyAuthVars = {
  Variables: SessionVariables & {
    permissionProfile: MemberPermissionProfile;
    workspaceId: string;
  };
};

export const requireWorkspaceMember = (
  getWorkspaceId: (c: Context<LegacyAuthVars>) => string | undefined
) =>
  createMiddleware<LegacyAuthVars>(async (c, next) => {
    const databases = c.get("databases");
    const user = c.get("user");

    const workspaceId = getWorkspaceId(c);
    if (!workspaceId) {
      return c.json({ error: "Missing workspaceId" }, 400);
    }

    const profile = await getMemberPermissionProfile(databases, workspaceId, user.$id);
    if (!profile) {
      return c.json(
        { error: "Unauthorized: you are not a member of this workspace" },
        401
      );
    }

    c.set("permissionProfile", profile);
    c.set("workspaceId", workspaceId);
    await next();
  });

export const requirePermission = (
  permissionKey: string,
  getContext?: (c: Context<LegacyAuthVars>) => PermissionContext | undefined
) =>
  createMiddleware<LegacyAuthVars>(async (c, next) => {
    const profile = c.get("permissionProfile");
    if (!profile) {
      return c.json({ error: "Unauthorized: no permission profile loaded" }, 401);
    }

    const ctx = getContext ? getContext(c) : undefined;
    if (!can(profile, permissionKey, ctx)) {
      return c.json(
        {
          error: `Forbidden: you need the '${permissionKey}' permission to perform this action`,
          requiredPermission: permissionKey,
          canRequest: true,
        },
        403
      );
    }

    await next();
  });

export function wsFromQuery(c: { req: { valid: (t: "query") => Record<string, string> } }): string | undefined {
  try {
    return (c.req.valid("query") as Record<string, string>)?.workspaceId;
  } catch {
    return undefined;
  }
}

export function wsFromParam(c: { req: { param: () => Record<string, string> } }): string | undefined {
  return c.req.param()?.workspaceId;
}

export function wsFromJson(c: { req: { valid: (t: "json") => Record<string, string> } }): string | undefined {
  try {
    return (c.req.valid("json") as Record<string, string>)?.workspaceId;
  } catch {
    return undefined;
  }
}
