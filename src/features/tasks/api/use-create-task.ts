import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<(typeof client.api.tasks)["$post"], 200>;
type RequestType = InferRequestType<(typeof client.api.tasks)["$post"]>;

export const useCreateTask = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ json }) => {
    const response = await client.api.tasks.$post({ json });
    return parseApiResponse<ResponseType>(response, "Failed to create task");
  },
  successMessage: "Task created",
  errorMessage: "Failed to create task",
  invalidateKeys: [
    queryKeys.tasks.all(),
    queryKeys.projects.analyticsRoot(),
    queryKeys.workspaces.analyticsRoot(),
    queryKeys.college.batchOverviewAll(),
    queryKeys.college.guideDashboardAll(),
    queryKeys.college.studentGroupAll(),
  ],
});
