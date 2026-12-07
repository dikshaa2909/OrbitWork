import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<(typeof client.api.roles)["$post"], 200>;
type RequestType = InferRequestType<(typeof client.api.roles)["$post"]>;

export const useCreateRole = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ json }) => {
    const response = await client.api.roles.$post({ json });
    return parseApiResponse<ResponseType>(response, "Failed to create role");
  },
  successMessage: "Role created successfully",
  errorMessage: "Failed to create role",
  invalidateKeys: [
    queryKeys.roles.all(),
    queryKeys.members.effectivePermissionsAll(),
    queryKeys.workspaces.bootstrapAll(),
    queryKeys.roles.auditLogsAll(),
  ],
});
