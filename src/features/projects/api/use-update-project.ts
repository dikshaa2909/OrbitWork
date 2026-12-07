import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.projects)[":projectId"]["$patch"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.projects)[":projectId"]["$patch"]
>;

export const useUpdateProject = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ form, param }) => {
    const response = await client.api.projects[":projectId"].$patch({ form, param });
    return parseApiResponse<ResponseType>(response, "Failed to update project");
  },
  successMessage: "Project updated",
  errorMessage: "Failed to update project",
  invalidateKeys: ({ data }) => [
    queryKeys.projects.all(),
    queryKeys.projects.detail(data.$id),
    queryKeys.projects.analytics(data.$id),
  ],
});
