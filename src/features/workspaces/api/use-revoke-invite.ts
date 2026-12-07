import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

export const useRevokeInvite = createApiMutation<
  unknown,
  { param: { workspaceId: string; inviteId: string } }
>({
  mutationFn: async ({ param }) => {
    const response = await client.api.workspaces[":workspaceId"].invites[":inviteId"].$delete({
      param,
    });
    return parseApiResponse(response, "Failed to revoke invitation");
  },
  successMessage: "Invitation revoked",
  errorMessage: "Failed to revoke invitation",
  invalidateKeys: (_, variables) => [
    queryKeys.workspaces.invites(variables.param.workspaceId),
  ],
});
