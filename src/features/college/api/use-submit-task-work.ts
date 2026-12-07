import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.college.tasks)[":taskId"]["submit-work"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.college.tasks)[":taskId"]["submit-work"]["$post"]
>;

export const useSubmitTaskWork = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const res = await client.api.college.tasks[":taskId"]["submit-work"].$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(res, "Failed to submit task for review");
  },
  successMessage: "Task work submitted to faculty guide for sign-off",
  errorMessage: "Failed to submit task for review",
  invalidateKeys: (_, variables) => [
    queryKeys.tasks.all(),
    queryKeys.tasks.detail(variables.param.taskId),
    queryKeys.college.studentGroupAll(),
    queryKeys.college.pendingTasksAll(),
    queryKeys.college.guideDashboardAll(),
    queryKeys.college.batchOverviewAll(),
  ],
});
