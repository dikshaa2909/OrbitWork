import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.projects)[":projectId"]["members"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.projects)[":projectId"]["members"]["$post"]
>;

export const useAssignProjectMember = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.projects[":projectId"].members.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(
      response,
      "Failed to assign project member override"
    );
  },
  successMessage: "Project role assigned",
  errorMessage: "Failed to assign project role",
  invalidateKeys: (_, { param }) => [
    queryKeys.projects.members(param.projectId),
    queryKeys.members.effectivePermissionsAll(),
    queryKeys.workspaces.bootstrapAll(),
  ],
});
