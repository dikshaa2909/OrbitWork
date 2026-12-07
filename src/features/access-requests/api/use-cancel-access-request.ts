import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface CancelAccessRequestPayload {
  requestId: string;
  workspaceId: string;
}

export const useCancelAccessRequest = createApiMutation<
  unknown,
  CancelAccessRequestPayload
>({
  mutationFn: async ({ requestId, workspaceId }) => {
    const response = await client.api["access-requests"][":requestId"].cancel.$post({
      param: { requestId },
      json: { workspaceId },
    });
    return parseApiResponse(response, "Failed to cancel request");
  },
  successMessage: "Access request cancelled",
  errorMessage: "Failed to cancel request",
  invalidateKeys: [queryKeys.accessRequests.all()],
});
