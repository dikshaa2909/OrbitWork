import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import type { AcademicTeam } from "../types";

interface UseGetTeamsProps {
  batchId?: string | null;
}

export const useGetAcademicTeams = ({ batchId }: UseGetTeamsProps = {}) => {
  return useQuery({
    enabled: Boolean(batchId),
    queryKey: queryKeys.college.teams(batchId || ""),
    queryFn: async () => {
      if (!batchId) return [];
      const res = await client.api.college.batches[":batchId"].teams.$get({
        param: { batchId },
      });
      const { data } = await parseApiResponse<{ data: AcademicTeam[] }>(
        res,
        "Failed to fetch academic teams"
      );
      return data;
    },
  });
};
