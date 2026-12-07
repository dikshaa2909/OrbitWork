import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.workspaces)[":workspaceId"]["$delete"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.workspaces)[":workspaceId"]["$delete"]
>;

export const useDeleteWorkspace = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param }) => {
    const response = await client.api.workspaces[":workspaceId"].$delete({ param });
    return parseApiResponse<ResponseType>(response, "Failed to delete workspace");
  },
  successMessage: "Workspace deleted",
  errorMessage: "Failed to delete workspace",
  invalidateKeys: ({ data }) => [
    queryKeys.workspaces.all(),
    queryKeys.workspaces.detail(data.$id),
    queryKeys.workspaces.bootstrapRoot(data.$id),
  ],
});
