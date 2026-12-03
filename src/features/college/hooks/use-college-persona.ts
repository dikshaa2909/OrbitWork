import { useWorkspaceContext } from "@/hooks/use-workspace-context";

export interface CollegePersonaHookResult {
  isHod: boolean;
  isGuide: boolean;
  isTeamLead: boolean;
  isStudent: boolean;
  persona: "HOD" | "FACULTY_GUIDE" | "TEAM_LEAD" | "STUDENT" | null;
  badgeLabel: "HOD / Coordinator" | "Faculty Guide" | "Team Lead" | "Student" | null;
  teamId: string | null;
  team: {
    id: string;
    teamCode: string;
    title: string;
    abstract?: string | null;
    projectId?: string | null;
    leadMemberId?: string | null;
    guideName?: string;
    guideUserId?: string | null;
  } | null;
  guidedTeamsCount: number;
  isLoading: boolean;
  refetch: () => void;
}

/**
 * True Role & Persona Resolution Hook for College Workspaces.
 * Thin compatibility facade backed directly by `useWorkspaceContext`.
 */
export const useCollegePersona = (workspaceIdParam?: string): CollegePersonaHookResult => {
  const { collegePersona, isLoading, refetch } = useWorkspaceContext({
    workspaceId: workspaceIdParam,
  });

  return {
    isHod: Boolean(collegePersona?.isHod),
    isGuide: Boolean(collegePersona?.isGuide),
    isTeamLead: Boolean(collegePersona?.isTeamLead),
    isStudent: Boolean(collegePersona?.isStudent),
    persona: collegePersona?.persona ?? null,
    badgeLabel: collegePersona?.badgeLabel ?? null,
    teamId: collegePersona?.teamId ?? null,
    team: collegePersona?.team ?? null,
    guidedTeamsCount: collegePersona?.guidedTeamsCount ?? 0,
    isLoading,
    refetch,
  };
};

