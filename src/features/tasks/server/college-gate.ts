import {
  ACADEMIC_TEAMS_ID,
  DATABASE_ID,
  TEAM_GUIDES_ID,
} from "@/config";
import { TaskStatus } from "@/features/tasks/types";
import { Workspace } from "@/features/workspaces/types";
import { MemberPermissionProfile, can } from "@/lib/permissions/engine";
import type { Databases, QueryFilter } from "@/lib/supabase";

const eqFilter = (attribute: string, value: unknown): QueryFilter => ({
  method: "equal",
  attribute,
  values: [value],
});

/**
 * Checks whether `memberId` (`public.members.id` TEXT) is explicitly assigned as
 * faculty guide in `team_guides` for the academic team linked to `projectId`.
 */
export async function isAssignedGuideForProject(
  databases: Databases,
  workspaceId: string,
  projectId: string | null | undefined,
  memberId: string
): Promise<boolean> {
  if (!projectId || !memberId) return false;

  const teams = await databases.listDocuments<{ $id: string; id?: string }>(
    DATABASE_ID,
    ACADEMIC_TEAMS_ID,
    [
      eqFilter("workspace_id", workspaceId),
      eqFilter("project_id", projectId),
    ]
  );

  if (!teams.documents.length) return false;
  const teamId = teams.documents[0].$id || teams.documents[0].id;
  if (!teamId) return false;

  const guides = await databases.listDocuments<{ $id: string }>(
    DATABASE_ID,
    TEAM_GUIDES_ID,
    [
      eqFilter("team_id", teamId),
      eqFilter("guide_member_id", memberId),
    ]
  );

  return guides.documents.length > 0;
}

export interface CollegeGateDecision {
  status: TaskStatus;
  verified_by?: string | null;
  verified_at?: string | null;
  isGateIntercepted: boolean;
  /** Ready-to-spread persistence fields for task creation / updates. */
  gateFields: Record<string, unknown>;
}

/**
 * Server-side `IN_REVIEW` -> `PENDING_GUIDE_REVIEW` gatekeeper for COLLEGE mode.
 * Ensures students / team leads cannot create, update, or bulk-update tasks straight into `DONE`
 * without verification by HOD/Owner/Admin or an explicitly assigned faculty guide.
 * Strictly writes `public.members.id` (TEXT) into `verified_by`.
 */
export async function enforceCollegeTaskGate(params: {
  databases: Databases;
  workspace: Workspace;
  profile: MemberPermissionProfile;
  projectId?: string | null;
  requestedStatus: TaskStatus;
  nowIso?: string;
}): Promise<CollegeGateDecision> {
  const {
    databases,
    workspace,
    profile,
    projectId,
    requestedStatus,
    nowIso = new Date().toISOString(),
  } = params;

  if (workspace.type !== "COLLEGE") {
    return {
      status: requestedStatus,
      isGateIntercepted: false,
      gateFields: { status: requestedStatus },
    };
  }

  if (requestedStatus === TaskStatus.DONE) {
    const hasVerifyPermission =
      profile.isWorkspaceOwner ||
      profile.role.level <= 1 ||
      can(profile, "tasks:verify") ||
      can(profile, "college:tasks.verify") ||
      can(profile, "college:batches.manage") ||
      (await isAssignedGuideForProject(
        databases,
        workspace.$id,
        projectId,
        profile.id
      ));

    if (hasVerifyPermission) {
      return {
        status: TaskStatus.DONE,
        verified_by: profile.id,
        verified_at: nowIso,
        isGateIntercepted: false,
        gateFields: {
          status: TaskStatus.DONE,
          verified_by: profile.id,
          verified_at: nowIso,
          verification_status: "APPROVED",
        },
      };
    }

    // Intercept student bypass attempt -> hold at IN_REVIEW (Pending Guide Verification)
    return {
      status: TaskStatus.IN_REVIEW,
      verified_by: null,
      verified_at: null,
      isGateIntercepted: true,
      gateFields: {
        status: TaskStatus.IN_REVIEW,
        verified_by: null,
        verified_at: null,
        verification_status: "PENDING_GUIDE_REVIEW",
      },
    };
  }

  if (requestedStatus === TaskStatus.IN_REVIEW) {
    return {
      status: TaskStatus.IN_REVIEW,
      verified_by: null,
      verified_at: null,
      isGateIntercepted: false,
      gateFields: {
        status: TaskStatus.IN_REVIEW,
        verified_by: null,
        verified_at: null,
        verification_status: "PENDING_GUIDE_REVIEW",
      },
    };
  }

  return {
    status: requestedStatus,
    isGateIntercepted: false,
    gateFields: { status: requestedStatus },
  };
}
