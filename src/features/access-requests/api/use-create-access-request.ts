import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface CreateAccessRequestPayload {
  workspaceId: string;
  permissionKey: string;
  resourceType?: string;
  resourceId?: string;
  duration?: "ONE_TIME" | "TIME_LIMITED" | "PERMANENT";
  reason?: string;
}

export const useCreateAccessRequest = createApiMutation<
  unknown,
  CreateAccessRequestPayload
>({
  mutationFn: async (json) => {
    const response = await client.api["access-requests"].$post({ json });
    return parseApiResponse(response, "Failed to submit access request");
  },
  successMessage: "Access request submitted to workspace admins",
  errorMessage: "Failed to submit access request",
  invalidateKeys: [
    queryKeys.accessRequests.mineAll(),
    queryKeys.accessRequests.reviewAll(),
    queryKeys.notifications.all(),
  ],
});
