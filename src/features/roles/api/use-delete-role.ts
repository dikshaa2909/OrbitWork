import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.roles)[":roleId"]["$delete"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.roles)[":roleId"]["$delete"]
>;

export const useDeleteRole = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, query }) => {
    const response = await client.api.roles[":roleId"].$delete({ param, query });
    return parseApiResponse<ResponseType>(response, "Failed to delete role");
  },
  successMessage: "Role deleted successfully",
  errorMessage: "Failed to delete role",
  invalidateKeys: [
    queryKeys.roles.all(),
    queryKeys.members.effectivePermissionsAll(),
    queryKeys.workspaces.bootstrapAll(),
    queryKeys.members.all(),
    queryKeys.roles.auditLogsAll(),
  ],
});
