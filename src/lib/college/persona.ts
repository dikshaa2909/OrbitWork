import "server-only";

import {
  ACADEMIC_TEAM_MEMBERS_ID,
  ACADEMIC_TEAMS_ID,
  DATABASE_ID,
  MEMBERS_ID,
  TEAM_GUIDES_ID,
} from "@/config";
import type { AcademicTeam, AcademicTeamMember, TeamGuide } from "@/features/college/types";
import type { MemberPermissionProfile } from "@/lib/permissions/engine";
import { Query, getAdminDatabases, getSupabaseAdminClient, type Databases } from "@/lib/supabase";

export interface CollegeTeamSummary {
  id: string;
  teamCode: string;
  title: string;
  abstract?: string | null;
  projectId?: string | null;
  leadMemberId?: string | null;
  guideName?: string;
  guideUserId?: string | null;
}

export interface CollegePersonaData {
  persona: "HOD" | "FACULTY_GUIDE" | "TEAM_LEAD" | "STUDENT";
  badgeLabel: "HOD / Coordinator" | "Faculty Guide" | "Team Lead" | "Student";
  isHod: boolean;
  isGuide: boolean;
  isTeamLead: boolean;
  isStudent: boolean;
  teamId: string | null;
  team: CollegeTeamSummary | null;
  guidedTeamsCount: number;
}

interface ResolvedUserInfo {
  id: string;
  name: string;
  email: string;
}

async function resolveGuideUsersMap(
  memberDocs: Array<{ id: string; userId: string; name?: string; email?: string }>,
  additionalUserIds: string[] = []
): Promise<Map<string, ResolvedUserInfo>> {
  const map = new Map<string, ResolvedUserInfo>();
  const supabase = getSupabaseAdminClient();
  const allUserIds = new Set<string>();

  for (const m of memberDocs) {
    if (m.userId) allUserIds.add(m.userId);
  }
  for (const uid of additionalUserIds) {
    if (uid) allUserIds.add(uid);
  }

  const uids = Array.from(allUserIds);
  const profileMap = new Map<string, { name: string; email: string }>();

  if (uids.length > 0) {
    try {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, name, email")
        .in("id", uids);

      if (profiles) {
        for (const p of profiles) {
          if (p.name || p.email) {
            profileMap.set(p.id, {
              name: p.name || p.email?.split("@")[0] || "User",
              email: p.email || "",
            });
          }
        }
      }
    } catch {
      // Ignore profile lookup errors
    }
  }

  for (const m of memberDocs) {
    const prof = profileMap.get(m.userId);
    const resolved: ResolvedUserInfo = {
      id: m.id,
      name: prof?.name || m.name || m.email?.split("@")[0] || "User",
      email: prof?.email || m.email || "",
    };
    map.set(m.id, resolved);
    map.set(m.userId, resolved);
  }

  profileMap.forEach((prof, uid) => {
    if (!map.has(uid)) {
      map.set(uid, { id: uid, name: prof.name, email: prof.email });
    }
  });

  return map;
}

/**
 * Resolves the caller's academic persona (HOD, FACULTY_GUIDE, TEAM_LEAD, or STUDENT)
 * and associated team/guide details for a workspace in parallel.
 */
export async function resolveCollegePersona(
  profile: MemberPermissionProfile,
  userId: string,
  adminDbOverride?: Databases
): Promise<CollegePersonaData> {
  const adminDatabases = adminDbOverride ?? getAdminDatabases("college:resolve-persona");
  const memberId = profile.id; // public.members.id (TEXT)

  const roleNameLower = (profile.role.name || "").toLowerCase();
  const isHod =
    Boolean(profile.isWorkspaceOwner) ||
    profile.role.level <= 10 ||
    roleNameLower.includes("owner") ||
    roleNameLower.includes("admin") ||
    roleNameLower.includes("hod") ||
    roleNameLower.includes("coordinator");

  const isFacultyRole =
    profile.role.level === 20 ||
    roleNameLower.includes("faculty") ||
    roleNameLower.includes("guide") ||
    roleNameLower.includes("project manager");

  // Fetch guide assignments and student team memberships in parallel
  // so we avoid sequential round-trips when resolving persona.
  const [guideDocs, memberTeams, leadTeamsFallback] = await Promise.all([
    adminDatabases
      .listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
        Query.contains("guide_member_id", [memberId, userId]),
        Query.limit(10),
      ])
      .catch(() => ({ documents: [] as TeamGuide[], total: 0 })),
    !isHod && !isFacultyRole
      ? adminDatabases
          .listDocuments<AcademicTeamMember>(DATABASE_ID, ACADEMIC_TEAM_MEMBERS_ID, [
            Query.contains("member_id", [memberId, userId]),
            Query.limit(1),
          ])
          .catch(() => ({ documents: [] as AcademicTeamMember[], total: 0 }))
      : Promise.resolve({ documents: [] as AcademicTeamMember[], total: 0 }),
    !isHod && !isFacultyRole
      ? adminDatabases
          .listDocuments<AcademicTeam>(DATABASE_ID, ACADEMIC_TEAMS_ID, [
            Query.contains("lead_member_id", [memberId, userId]),
            Query.limit(1),
          ])
          .catch(() => ({ documents: [] as AcademicTeam[], total: 0 }))
      : Promise.resolve({ documents: [] as AcademicTeam[], total: 0 }),
  ]);

  const isGuide = !isHod && (guideDocs.total > 0 || isFacultyRole);

  let isTeamLead = false;
  let isStudent = false;
  let teamId: string | null = null;
  let teamData: CollegeTeamSummary | null = null;

  if (!isHod && !isGuide) {
    let atmRole: string | undefined;
    if (memberTeams.total > 0) {
      const atm = memberTeams.documents[0];
      teamId = atm.team_id;
      atmRole = atm.role;
      isTeamLead = atm.role === "LEAD";
      isStudent = !isTeamLead;
    } else if (leadTeamsFallback.total > 0) {
      teamId = leadTeamsFallback.documents[0].id;
      isTeamLead = true;
      isStudent = false;
    } else {
      isStudent = true;
    }

    if (teamId) {
      try {
        const [teamDoc, tgDoc] = await Promise.all([
          adminDatabases.getDocument<AcademicTeam>(
            DATABASE_ID,
            ACADEMIC_TEAMS_ID,
            teamId
          ),
          adminDatabases
            .listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
              Query.equal("team_id", teamId),
              Query.limit(1),
            ])
            .catch(() => ({ documents: [] as TeamGuide[], total: 0 })),
        ]);

        let guideName = "Not Assigned";
        let guideUserId: string | null = null;

        if (tgDoc.total > 0) {
          const gId = tgDoc.documents[0].guide_member_id;
          const gMember = await adminDatabases
            .getDocument<{ name?: string; email?: string; userId?: string }>(
              DATABASE_ID,
              MEMBERS_ID,
              gId
            )
            .catch(() => null);
          guideUserId = gMember?.userId || gId;
          const resMap = await resolveGuideUsersMap(
            gMember ? [gMember as { id: string; userId: string; name?: string; email?: string }] : [],
            [guideUserId]
          );
          guideName = resMap.get(guideUserId)?.name || resMap.get(gId)?.name || "Faculty Guide";
        }

        // Single source of truth for Team Lead
        const isOfficialLead = teamDoc.lead_member_id
          ? teamDoc.lead_member_id === memberId || teamDoc.lead_member_id === userId
          : atmRole === "LEAD";
        isTeamLead = isOfficialLead;
        isStudent = !isOfficialLead;

        teamData = {
          id: teamDoc.id,
          teamCode: teamDoc.team_code,
          title: teamDoc.title,
          abstract: teamDoc.abstract,
          projectId: teamDoc.project_id,
          leadMemberId: teamDoc.lead_member_id,
          guideName,
          guideUserId,
        };
      } catch {
        // Fallback if team lookup fails
      }
    }
  }

  let persona: CollegePersonaData["persona"];
  let badgeLabel: CollegePersonaData["badgeLabel"];

  if (isHod) {
    persona = "HOD";
    badgeLabel = "HOD / Coordinator";
  } else if (isGuide) {
    persona = "FACULTY_GUIDE";
    badgeLabel = "Faculty Guide";
  } else if (isTeamLead) {
    persona = "TEAM_LEAD";
    badgeLabel = "Team Lead";
  } else {
    persona = "STUDENT";
    badgeLabel = "Student";
  }

  return {
    persona,
    badgeLabel,
    isHod,
    isGuide,
    isTeamLead,
    isStudent,
    teamId,
    team: teamData,
    guidedTeamsCount: guideDocs.total,
  };
}
