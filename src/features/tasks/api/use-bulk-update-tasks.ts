import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.tasks)["bulk-update"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.tasks)["bulk-update"]["$post"]
>;

export const useBulkUpdateTasks = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ json }) => {
    const response = await client.api.tasks["bulk-update"].$post({ json });
    return parseApiResponse<ResponseType>(response, "Failed to update tasks");
  },
  successMessage: "Tasks updated",
  errorMessage: "Failed to update tasks",
  invalidateKeys: [
    queryKeys.tasks.all(),
    queryKeys.projects.analyticsRoot(),
    queryKeys.workspaces.analyticsRoot(),
    queryKeys.college.batchOverviewAll(),
    queryKeys.college.guideDashboardAll(),
    queryKeys.college.studentGroupAll(),
    queryKeys.college.pendingTasksAll(),
  ],
});
