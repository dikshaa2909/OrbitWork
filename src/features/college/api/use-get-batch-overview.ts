import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import type { BatchGroupProgress } from "../types";

interface UseGetBatchOverviewProps {
  batchId?: string;
}

export const useGetBatchOverview = ({ batchId }: UseGetBatchOverviewProps = {}) => {
  return useQuery({
    enabled: Boolean(batchId),
    queryKey: queryKeys.college.batchOverview(batchId || ""),
    queryFn: async () => {
      if (!batchId) return [];
      const res = await client.api.college.batches[":batchId"].overview.$get({
        param: { batchId },
      });
      const { data } = await parseApiResponse<{ data: BatchGroupProgress[] }>(
        res,
        "Failed to fetch batch overview"
      );
      return data;
    },
  });
};
