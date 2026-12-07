import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.roles)[":roleId"]["$patch"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.roles)[":roleId"]["$patch"]
>;

export const useUpdateRole = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ json, param }) => {
    const response = await client.api.roles[":roleId"].$patch({ json, param });
    return parseApiResponse<ResponseType>(response, "Failed to update role");
  },
  successMessage: "Role updated successfully",
  errorMessage: "Failed to update role",
  invalidateKeys: [
    queryKeys.roles.all(),
    queryKeys.members.effectivePermissionsAll(),
    queryKeys.workspaces.bootstrapAll(),
    queryKeys.roles.auditLogsAll(),
  ],
});
