import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.tasks)[":taskId"]["$patch"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.tasks)[":taskId"]["$patch"]
>;

export const useUpdateTask = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ json, param }) => {
    const response = await client.api.tasks[":taskId"].$patch({ json, param });
    return parseApiResponse<ResponseType>(response, "Failed to update task");
  },
  successMessage: "Task updated",
  errorMessage: "Failed to update task",
  invalidateKeys: ({ data }) => [
    queryKeys.tasks.all(),
    queryKeys.tasks.detail(data.$id),
    queryKeys.projects.analyticsRoot(),
    queryKeys.workspaces.analyticsRoot(),
    queryKeys.college.batchOverviewAll(),
    queryKeys.college.guideDashboardAll(),
    queryKeys.college.studentGroupAll(),
    queryKeys.college.pendingTasksAll(),
  ],
});
