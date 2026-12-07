import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface ApproveAccessRequestPayload {
  requestId: string;
  workspaceId: string;
  grantType: "ONE_TIME" | "TIME_LIMITED" | "PERMANENT";
  expiresAt?: string;
  reviewNote?: string;
}

export const useApproveAccessRequest = createApiMutation<
  unknown,
  ApproveAccessRequestPayload
>({
  mutationFn: async ({
    requestId,
    workspaceId,
    grantType,
    expiresAt,
    reviewNote,
  }) => {
    const response = await client.api["access-requests"][":requestId"].approve.$post({
      param: { requestId },
      json: { workspaceId, grantType, expiresAt, reviewNote },
    });
    return parseApiResponse(response, "Failed to approve request");
  },
  successMessage: "Access request approved",
  errorMessage: "Failed to approve request",
  invalidateKeys: [
    queryKeys.accessRequests.all(),
    queryKeys.members.effectivePermissionsAll(),
    queryKeys.workspaces.bootstrapAll(),
    queryKeys.notifications.all(),
  ],
});
