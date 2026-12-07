import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.teams)[":teamId"]["$delete"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.teams)[":teamId"]["$delete"]
>;

export const useDeleteTeam = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param }) => {
    const response = await client.api.teams[":teamId"].$delete({ param });
    return parseApiResponse<ResponseType>(response, "Failed to delete team");
  },
  successMessage: "Team deleted successfully",
  errorMessage: "Failed to delete team",
  invalidateKeys: [queryKeys.teams.all(), queryKeys.teams.hierarchyAll()],
});
