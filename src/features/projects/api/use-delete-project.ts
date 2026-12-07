import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.projects)[":projectId"]["$delete"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.projects)[":projectId"]["$delete"]
>;

export const useDeleteProject = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param }) => {
    const response = await client.api.projects[":projectId"].$delete({ param });
    return parseApiResponse<ResponseType>(response, "Failed to delete project");
  },
  successMessage: "Project deleted",
  errorMessage: "Failed to delete project",
  invalidateKeys: ({ data }) => [
    queryKeys.projects.all(),
    queryKeys.projects.detail(data.$id),
    queryKeys.projects.analytics(data.$id),
    queryKeys.workspaces.analyticsRoot(),
  ],
});
