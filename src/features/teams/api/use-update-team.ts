import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.teams)[":teamId"]["$patch"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.teams)[":teamId"]["$patch"]
>;

export const useUpdateTeam = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.teams[":teamId"].$patch({ param, json });
    return parseApiResponse<ResponseType>(response, "Failed to update team");
  },
  successMessage: "Team updated successfully",
  errorMessage: "Failed to update team",
  invalidateKeys: [queryKeys.teams.all(), queryKeys.teams.hierarchyAll()],
});
