import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.tasks)[":taskId"]["links"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.tasks)[":taskId"]["links"]["$post"]
>;

export const useCreateTaskLink = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.tasks[":taskId"].links.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(response, "Failed to link task");
  },
  successMessage: "Task linked",
  errorMessage: "Failed to link task",
  invalidateKeys: (_, variables) => [
    queryKeys.tasks.links(variables.param.taskId),
  ],
});
