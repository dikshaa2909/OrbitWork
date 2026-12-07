import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.roles)[":roleId"]["clone"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.roles)[":roleId"]["clone"]["$post"]
>;

export const useCloneRole = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.roles[":roleId"].clone.$post({ param, json });
    return parseApiResponse<ResponseType>(response, "Failed to clone role");
  },
  successMessage: "Role cloned successfully",
  errorMessage: "Failed to clone role",
  invalidateKeys: [queryKeys.roles.all(), queryKeys.roles.auditLogsAll()],
});
