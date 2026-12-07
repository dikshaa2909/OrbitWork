import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import type { GuideTaskVerificationItem } from "../types";

interface UseGetPendingTasksProps {
  workspaceId?: string;
  batchId?: string;
}

export const useGetPendingTasks = ({
  workspaceId,
  batchId,
}: UseGetPendingTasksProps = {}) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.college.pendingTasks(workspaceId || "", batchId),
    queryFn: async () => {
      if (!workspaceId) return [];
      const res = await client.api.college.guide["pending-tasks"].$get({
        query: { workspaceId, batchId },
      });
      const { data } = await parseApiResponse<{ data: GuideTaskVerificationItem[] }>(
        res,
        "Failed to fetch pending verification tasks"
      );
      return data;
    },
  });
};
