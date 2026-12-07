import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.workspaces)[":workspaceId"]["reset-invite-code"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.workspaces)[":workspaceId"]["reset-invite-code"]["$post"]
>;

export const useResetInviteCode = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param }) => {
    const response = await client.api.workspaces[":workspaceId"]["reset-invite-code"].$post({
      param,
    });
    return parseApiResponse<ResponseType>(response, "Failed to reset invite code");
  },
  successMessage: "Invite code reset",
  errorMessage: "Failed to reset invite code",
  invalidateKeys: ({ data }) => [
    queryKeys.workspaces.all(),
    queryKeys.workspaces.detail(data.$id),
    queryKeys.workspaces.bootstrapRoot(data.$id),
  ],
});
