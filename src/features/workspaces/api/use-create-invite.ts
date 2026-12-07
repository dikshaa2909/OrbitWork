import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import { MemberRole } from "@/features/members/types";

interface UseCreateInviteProps {
  param: { workspaceId: string };
  json: { email: string; role: MemberRole };
}

export const useCreateInvite = createApiMutation<unknown, UseCreateInviteProps>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.workspaces[":workspaceId"].invites.$post({
      param,
      json,
    });
    return parseApiResponse(response, "Failed to send invitation");
  },
  successMessage: "Invitation created and sent!",
  errorMessage: "Failed to send invitation",
  invalidateKeys: (_, variables) => [
    queryKeys.workspaces.invites(variables.param.workspaceId),
  ],
});
