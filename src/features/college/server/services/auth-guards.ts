import {
  ACADEMIC_TEAMS_ID,
  ACADEMIC_TEAM_MEMBERS_ID,
  BATCHES_ID,
  DATABASE_ID,
  TEAM_GUIDES_ID,
} from "@/config";
import type {
  AcademicTeam,
  AcademicTeamMember,
  Batch,
  TeamGuide,
} from "@/features/college/types";
import type { CollegePersonaData } from "@/lib/college/persona";
import type { MemberPermissionProfile } from "@/lib/permissions/engine";
import type { Databases } from "@/lib/supabase";
import { containsFilter, eqFilter, limitFilter, verifyWorkspaceMemberId } from "@/lib/workspace-member";

export { verifyWorkspaceMemberId };

export class CollegeGuardError extends Error {
  status: 400 | 403 | 404;

  constructor(message: string, status: 400 | 403 | 404 = 403) {
    super(message);
    this.name = "CollegeGuardError";
    this.status = status;
  }
}

export function isHodActor(
  profile: MemberPermissionProfile | null | undefined,
  permissions?: { can: (key: string) => boolean } | null,
  collegePersona?: CollegePersonaData | null
): boolean {
  if (!profile) return false;
  return Boolean(
    collegePersona?.isHod ||
      profile.isWorkspaceOwner ||
      (profile.role?.level !== undefined && profile.role.level <= 10) ||
      permissions?.can("college:batches.manage")
  );
}

export async function assertBatchInWorkspace(
  databases: Databases,
  batchId: string,
  workspaceId: string
): Promise<Batch> {
  const batch = await databases
    .getDocument<Batch>(DATABASE_ID, BATCHES_ID, batchId)
    .catch(() => null);

  if (!batch) {
    throw new CollegeGuardError("Batch not found", 404);
  }
  if (batch.workspace_id !== workspaceId) {
    throw new CollegeGuardError("Forbidden: Batch belongs to a different workspace", 403);
  }
  return batch;
}

export async function assertTeamInWorkspace(
  databases: Databases,
  teamId: string,
  workspaceId: string
): Promise<{ team: AcademicTeam; batch: Batch }> {
  const team = await databases
    .getDocument<AcademicTeam>(DATABASE_ID, ACADEMIC_TEAMS_ID, teamId)
    .catch(() => null);

  if (!team) {
    throw new CollegeGuardError("Academic team not found", 404);
  }

  const batch = await assertBatchInWorkspace(databases, team.batch_id, workspaceId);
  return { team, batch };
}

export async function assertAssignedGuide(
  databases: Databases,
  teamId: string,
  memberId: string,
  isHod: boolean,
  fallbackUserId?: string
): Promise<void> {
  if (isHod) return;

  const identifiers = Array.from(
    new Set([memberId, ...(fallbackUserId ? [fallbackUserId] : [])].filter(Boolean))
  );

  if (identifiers.length === 0) {
    throw new CollegeGuardError("Forbidden: Assigned faculty guide required", 403);
  }

  const guideMatch = await databases
    .listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
      eqFilter("team_id", teamId),
      containsFilter("guide_member_id", identifiers),
      limitFilter(1),
    ])
    .catch(() => ({ documents: [] as TeamGuide[] }));

  if (guideMatch.documents.length === 0) {
    throw new CollegeGuardError(
      "Forbidden: Only an assigned faculty guide or HOD can perform this action",
      403
    );
  }
}

export async function assertTeamMemberOrGuide(
  databases: Databases,
  teamId: string,
  memberId: string,
  isHod: boolean,
  fallbackUserId?: string
): Promise<void> {
  if (isHod) return;

  const identifiers = Array.from(
    new Set([memberId, ...(fallbackUserId ? [fallbackUserId] : [])].filter(Boolean))
  );

  if (identifiers.length === 0) {
    throw new CollegeGuardError("Forbidden: Not authorized for this academic group", 403);
  }

  const [guideMatch, memberMatch, teamDoc] = await Promise.all([
    databases
      .listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
        eqFilter("team_id", teamId),
        containsFilter("guide_member_id", identifiers),
        limitFilter(1),
      ])
      .catch(() => ({ documents: [] as TeamGuide[] })),
    databases
      .listDocuments<AcademicTeamMember>(DATABASE_ID, ACADEMIC_TEAM_MEMBERS_ID, [
        eqFilter("team_id", teamId),
        containsFilter("member_id", identifiers),
        limitFilter(1),
      ])
      .catch(() => ({ documents: [] as AcademicTeamMember[] })),
    databases
      .getDocument<AcademicTeam>(DATABASE_ID, ACADEMIC_TEAMS_ID, teamId)
      .catch(() => null),
  ]);

  const isLeadOnTeam = Boolean(
    teamDoc?.lead_member_id && identifiers.includes(teamDoc.lead_member_id)
  );

  if (
    guideMatch.documents.length === 0 &&
    memberMatch.documents.length === 0 &&
    !isLeadOnTeam
  ) {
    throw new CollegeGuardError(
      "Forbidden: Only members or assigned guides of this group can access this resource",
      403
    );
  }
}
