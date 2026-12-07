import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetMyRequestsProps {
  workspaceId: string;
}

export const useGetMyRequests = ({ workspaceId }: UseGetMyRequestsProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.accessRequests.mine(workspaceId),
    queryFn: async () => {
      const response = await client.api["access-requests"].mine.$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<{
        data: Awaited<ReturnType<Awaited<ReturnType<(typeof client.api)["access-requests"]["mine"]["$get"]>>["json"]>>["data"];
      }>(response, "Failed to fetch your access requests");
      return data;
    },
  });
};
