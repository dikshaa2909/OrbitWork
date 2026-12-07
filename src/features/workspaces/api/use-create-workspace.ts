import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<(typeof client.api.workspaces)["$post"], 200>;
type RequestType = InferRequestType<(typeof client.api.workspaces)["$post"]>;

export const useCreateWorkspace = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ form }) => {
    const response = await client.api.workspaces.$post({ form });
    return parseApiResponse<ResponseType>(response, "Failed to create workspace");
  },
  successMessage: "Workspace created",
  errorMessage: "Failed to create workspace",
  invalidateKeys: [queryKeys.workspaces.all()],
});
