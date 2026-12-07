import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<(typeof client.api.projects)["$post"], 200>;
type RequestType = InferRequestType<(typeof client.api.projects)["$post"]>;

export const useCreateProject = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ form }) => {
    const response = await client.api.projects.$post({ form });
    return parseApiResponse<ResponseType>(response, "Failed to create project");
  },
  successMessage: "Project created",
  errorMessage: "Failed to create project",
  invalidateKeys: [queryKeys.projects.all()],
});
