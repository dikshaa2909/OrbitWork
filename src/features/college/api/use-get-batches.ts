import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import type { Batch } from "../types";

interface UseGetBatchesProps {
  workspaceId?: string;
}

export const useGetBatches = ({ workspaceId }: UseGetBatchesProps = {}) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.college.batches(workspaceId || ""),
    queryFn: async () => {
      if (!workspaceId) return [];
      const res = await client.api.college.workspaces[":workspaceId"].batches.$get({
        param: { workspaceId },
      });
      const { data } = await parseApiResponse<{ data: Batch[] }>(
        res,
        "Failed to fetch batches"
      );
      return data;
    },
  });
};
