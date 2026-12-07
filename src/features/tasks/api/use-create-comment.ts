import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.tasks)[":taskId"]["comments"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.tasks)[":taskId"]["comments"]["$post"]
>;

export const useCreateComment = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.tasks[":taskId"].comments.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(response, "Failed to post comment");
  },
  successMessage: "Comment added",
  errorMessage: "Failed to post comment",
  invalidateKeys: (_, variables) => [
    queryKeys.tasks.comments(variables.param.taskId),
    queryKeys.tasks.activity(variables.param.taskId),
  ],
});
