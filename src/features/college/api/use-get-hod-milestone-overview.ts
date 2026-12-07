import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import type { HodMilestoneOverviewResponse } from "../types";

interface UseGetHodMilestoneOverviewProps {
  batchId?: string | null;
}

export const useGetHodMilestoneOverview = ({
  batchId,
}: UseGetHodMilestoneOverviewProps) => {
  return useQuery({
    enabled: Boolean(batchId),
    queryKey: queryKeys.college.hodMilestoneOverview(batchId || ""),
    queryFn: async (): Promise<HodMilestoneOverviewResponse | null> => {
      if (!batchId) return null;
      const res = await client.api.college.batches[":batchId"]["hod-milestone-overview"].$get({
        param: { batchId },
      });
      const { data } = await parseApiResponse<{ data: HodMilestoneOverviewResponse }>(
        res,
        "Failed to fetch department milestone overview"
      );
      return data;
    },
  });
};
