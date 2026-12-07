import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetNotificationsProps {
  workspaceId?: string;
  read?: "true" | "false";
}

export const useGetNotifications = ({
  workspaceId,
  read,
}: UseGetNotificationsProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.notifications.list(workspaceId, read),
    queryFn: async () => {
      if (!workspaceId) return { documents: [], total: 0 };
      const response = await client.api.notifications.$get({
        query: { workspaceId, read },
      });
      const { data } = await parseApiResponse<{
        data: Awaited<ReturnType<Awaited<ReturnType<typeof client.api.notifications.$get>>["json"]>>["data"];
      }>(response, "Failed to fetch notifications");
      return data;
    },
    refetchInterval: 30000,
  });
};
