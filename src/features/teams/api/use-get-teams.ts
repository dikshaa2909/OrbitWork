import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import { Team } from "../types";

interface UseGetTeamsProps {
  workspaceId?: string;
}

export const useGetTeams = ({ workspaceId }: UseGetTeamsProps = {}) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.teams.list(workspaceId || ""),
    queryFn: async () => {
      if (!workspaceId) return [];
      const response = await client.api.teams.$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<{ data: Team[] }>(
        response,
        "Failed to fetch teams"
      );
      return data;
    },
  });
};
