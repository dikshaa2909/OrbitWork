import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.tasks)[":taskId"]["$delete"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.tasks)[":taskId"]["$delete"]
>;

export const useDeleteTask = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param }) => {
    const response = await client.api.tasks[":taskId"].$delete({ param });
    return parseApiResponse<ResponseType>(response, "Failed to delete task");
  },
  successMessage: "Task deleted",
  errorMessage: "Failed to delete task",
  invalidateKeys: ({ data }) => [
    queryKeys.tasks.all(),
    queryKeys.tasks.detail(data.$id),
    queryKeys.projects.analyticsRoot(),
    queryKeys.workspaces.analyticsRoot(),
    queryKeys.college.batchOverviewAll(),
    queryKeys.college.guideDashboardAll(),
    queryKeys.college.studentGroupAll(),
  ],
});
