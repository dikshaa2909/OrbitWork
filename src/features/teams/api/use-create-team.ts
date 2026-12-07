import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<(typeof client.api.teams)["$post"], 200>;
type RequestType = InferRequestType<(typeof client.api.teams)["$post"]>;

export const useCreateTeam = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ json }) => {
    const response = await client.api.teams.$post({ json });
    return parseApiResponse<ResponseType>(response, "Failed to create team");
  },
  successMessage: "Team created successfully",
  errorMessage: "Failed to create team",
  invalidateKeys: [queryKeys.teams.all(), queryKeys.teams.hierarchyAll()],
});
