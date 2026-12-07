import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

export const useMarkNotificationRead = createApiMutation<
  unknown,
  { notificationId: string }
>({
  mutationFn: async ({ notificationId }) => {
    const response = await client.api.notifications[":notificationId"].read.$patch({
      param: { notificationId },
    });
    return parseApiResponse(response, "Failed to mark notification as read");
  },
  errorMessage: "Failed to mark notification as read",
  invalidateKeys: [queryKeys.notifications.all()],
});
