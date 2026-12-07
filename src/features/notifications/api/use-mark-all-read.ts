import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

export const useMarkAllRead = createApiMutation<
  unknown,
  { workspaceId: string }
>({
  mutationFn: async ({ workspaceId }) => {
    const response = await client.api.notifications["read-all"].$post({
      json: { workspaceId },
    });
    return parseApiResponse(response, "Failed to mark all notifications as read");
  },
  errorMessage: "Failed to mark notifications as read",
  invalidateKeys: [queryKeys.notifications.all()],
});
