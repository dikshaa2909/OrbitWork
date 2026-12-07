import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import type { AcademicTeam, Batch, TeamMilestoneItem } from "../types";

interface UseGetTeamMilestonesProps {
  teamId?: string | null;
}

interface TeamMilestonesData {
  team: AcademicTeam;
  batch: Batch;
  milestones: TeamMilestoneItem[];
}

export const useGetTeamMilestones = ({ teamId }: UseGetTeamMilestonesProps) => {
  return useQuery({
    enabled: Boolean(teamId),
    queryKey: queryKeys.college.teamMilestones(teamId || ""),
    queryFn: async (): Promise<TeamMilestonesData | null> => {
      if (!teamId) return null;
      const res = await client.api.college.teams[":teamId"].milestones.$get({
        param: { teamId },
      });
      const { data } = await parseApiResponse<{ data: TeamMilestonesData }>(
        res,
        "Failed to fetch group milestones"
      );
      return data;
    },
  });
};
