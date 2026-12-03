import { useWorkspaceBootstrap } from "@/features/workspaces/api/use-workspace-bootstrap";

export interface AcademicTeamSummary {
  id: string;
  teamCode: string;
  title: string;
  abstract?: string | null;
  projectId?: string | null;
  leadMemberId?: string | null;
  guideName?: string;
  guideUserId?: string | null;
}

export interface CollegePersonaResponse {
  persona: "HOD" | "FACULTY_GUIDE" | "TEAM_LEAD" | "STUDENT";
  badgeLabel: "HOD / Coordinator" | "Faculty Guide" | "Team Lead" | "Student";
  isHod: boolean;
  isGuide: boolean;
  isTeamLead: boolean;
  isStudent: boolean;
  teamId: string | null;
  team: AcademicTeamSummary | null;
  guidedTeamsCount: number;
}

interface UseGetCollegePersonaProps {
  workspaceId?: string;
}

export const useGetCollegePersona = ({ workspaceId }: UseGetCollegePersonaProps = {}) => {
  const query = useWorkspaceBootstrap({ workspaceId });

  return {
    ...query,
    data: (query.data?.collegePersona ?? null) as CollegePersonaResponse | null | undefined,
  };
};
