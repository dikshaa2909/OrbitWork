import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface RevokeInviteLinkPayload {
  linkId: string;
  workspaceId: string;
}

export const useRevokeInviteLink = createApiMutation<
  unknown,
  RevokeInviteLinkPayload
>({
  mutationFn: async ({ linkId, workspaceId }) => {
    const response = await client.api["invite-links"][":linkId"].$delete({
      param: { linkId },
      json: { workspaceId },
    });
    return parseApiResponse(response, "Failed to revoke invite link");
  },
  successMessage: "Invite link revoked",
  errorMessage: "Failed to revoke invite link",
  invalidateKeys: [queryKeys.inviteLinks.all()],
});
