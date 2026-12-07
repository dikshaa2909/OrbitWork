import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.college.workspaces)[":workspaceId"]["batches"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.college.workspaces)[":workspaceId"]["batches"]["$post"]
>;

export const useCreateBatch = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const res = await client.api.college.workspaces[":workspaceId"].batches.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(res, "Failed to create batch");
  },
  successMessage: "Academic batch created",
  errorMessage: "Failed to create batch",
  invalidateKeys: (_, variables) => [
    queryKeys.college.batches(variables.param.workspaceId),
    queryKeys.college.guideDashboardAll(),
  ],
});
