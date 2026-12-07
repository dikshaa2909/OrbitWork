import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.projects)[":projectId"]["members"][":memberId"]["$delete"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.projects)[":projectId"]["members"][":memberId"]["$delete"]
>;

export const useRemoveProjectMember = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param }) => {
    const response = await client.api.projects[":projectId"].members[":memberId"].$delete({
      param,
    });
    return parseApiResponse<ResponseType>(
      response,
      "Failed to remove project member override"
    );
  },
  successMessage: "Project role override removed",
  errorMessage: "Failed to remove project override",
  invalidateKeys: (_, { param }) => [
    queryKeys.projects.members(param.projectId),
    queryKeys.members.effectivePermissionsAll(),
    queryKeys.workspaces.bootstrapAll(),
  ],
});
