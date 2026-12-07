import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.college.tasks)[":taskId"]["verify"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.college.tasks)[":taskId"]["verify"]["$post"]
>;

export const useVerifyTask = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const res = await client.api.college.tasks[":taskId"].verify.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(res, "Failed to submit verification decision");
  },
  successMessage: (data) =>
    data.data.status === "DONE"
      ? "Task verified and approved into Done"
      : "Changes requested from student team",
  errorMessage: "Failed to submit verification decision",
  invalidateKeys: (_, variables) => [
    queryKeys.tasks.all(),
    queryKeys.tasks.detail(variables.param.taskId),
    queryKeys.college.pendingTasksAll(),
    queryKeys.college.batchOverviewAll(),
    queryKeys.college.guideDashboardAll(),
    queryKeys.college.studentGroupAll(),
  ],
});
