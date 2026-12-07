import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface DenyAccessRequestPayload {
  requestId: string;
  workspaceId: string;
  reviewNote?: string;
}

export const useDenyAccessRequest = createApiMutation<
  unknown,
  DenyAccessRequestPayload
>({
  mutationFn: async ({ requestId, workspaceId, reviewNote }) => {
    const response = await client.api["access-requests"][":requestId"].deny.$post({
      param: { requestId },
      json: { workspaceId, reviewNote },
    });
    return parseApiResponse(response, "Failed to deny request");
  },
  successMessage: "Access request denied",
  errorMessage: "Failed to deny request",
  invalidateKeys: [
    queryKeys.accessRequests.all(),
    queryKeys.notifications.all(),
  ],
});
