import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.members)[":memberId"]["$patch"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.members)[":memberId"]["$patch"]
>;

export const useUpdateMember = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.members[":memberId"].$patch({ param, json });
    return parseApiResponse<ResponseType>(response, "Failed to update member");
  },
  successMessage: "Member updated",
  errorMessage: "Failed to update member",
  invalidateKeys: [
    queryKeys.members.all(),
    queryKeys.members.currentAll(),
    queryKeys.workspaces.bootstrapAll(),
    queryKeys.workspaces.all(),
  ],
});
