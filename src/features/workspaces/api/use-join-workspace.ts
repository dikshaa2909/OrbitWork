import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.workspaces)[":workspaceId"]["join"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.workspaces)[":workspaceId"]["join"]["$post"]
>;

export const useJoinWorkspace = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.workspaces[":workspaceId"].join.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(response, "Failed to join workspace");
  },
  successMessage: "Joined workspace",
  errorMessage: "Failed to join workspace",
  invalidateKeys: ({ data }) => [
    queryKeys.workspaces.all(),
    queryKeys.workspaces.detail(data.$id),
    queryKeys.workspaces.bootstrapRoot(data.$id),
  ],
});
