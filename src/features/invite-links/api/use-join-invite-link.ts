import { InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type JoinResponse = InferResponseType<
  (typeof client.api)["invite-links"]["join"]["$post"],
  200
>;

export const useJoinInviteLink = createApiMutation<
  JoinResponse,
  { code: string }
>({
  mutationFn: async (json) => {
    const response = await client.api["invite-links"].join.$post({ json });
    return parseApiResponse<JoinResponse>(response, "Failed to join workspace");
  },
  successMessage: "Successfully joined workspace!",
  errorMessage: "Failed to join workspace",
  invalidateKeys: [
    queryKeys.workspaces.all(),
    queryKeys.members.all(),
    queryKeys.workspaces.bootstrapAll(),
  ],
});
