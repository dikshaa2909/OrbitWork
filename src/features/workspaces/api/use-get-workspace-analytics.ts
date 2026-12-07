import { useQuery } from "@tanstack/react-query";
import { InferResponseType } from "hono";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetWorkspaceAnalyticsProps {
  workspaceId: string;
}

export type WorkspaceAnalyticsResponseType = InferResponseType<
  (typeof client.api.workspaces)[":workspaceId"]["analytics"]["$get"],
  200
>;

export const useGetWorkspaceAnalytics = ({
  workspaceId,
}: UseGetWorkspaceAnalyticsProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.workspaces.analytics(workspaceId),
    queryFn: async () => {
      const response = await client.api.workspaces[":workspaceId"].analytics.$get({
        param: { workspaceId },
      });
      const { data } = await parseApiResponse<WorkspaceAnalyticsResponseType>(
        response,
        "Failed to fetch workspace analytics"
      );
      return data;
    },
  });
};
