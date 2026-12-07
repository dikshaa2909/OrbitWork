import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.members)[":memberId"]["$delete"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.members)[":memberId"]["$delete"]
>;

export const useDeleteMember = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param }) => {
    const response = await client.api.members[":memberId"].$delete({ param });
    return parseApiResponse<ResponseType>(response, "Failed to delete member");
  },
  successMessage: "Member removed",
  errorMessage: "Failed to delete member",
  invalidateKeys: [
    queryKeys.members.all(),
    queryKeys.members.currentAll(),
    queryKeys.workspaces.bootstrapAll(),
    queryKeys.workspaces.all(),
  ],
});
