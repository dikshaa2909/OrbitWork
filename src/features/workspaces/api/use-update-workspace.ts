import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.workspaces)[":workspaceId"]["$patch"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.workspaces)[":workspaceId"]["$patch"]
>;

export const useUpdateWorkspace = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ form, param }) => {
    const response = await client.api.workspaces[":workspaceId"].$patch({
      form,
      param,
    });
    return parseApiResponse<ResponseType>(response, "Failed to update workspace");
  },
  successMessage: "Workspace updated",
  errorMessage: "Failed to update workspace",
  invalidateKeys: ({ data }) => [
    queryKeys.workspaces.all(),
    queryKeys.workspaces.detail(data.$id),
    queryKeys.workspaces.bootstrapRoot(data.$id),
  ],
});
