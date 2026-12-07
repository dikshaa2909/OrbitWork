import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.sprints)[":sprintId"]["$patch"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.sprints)[":sprintId"]["$patch"]
>;

export const useUpdateSprint = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.sprints[":sprintId"].$patch({ param, json });
    return parseApiResponse<ResponseType>(response, "Failed to update sprint");
  },
  successMessage: "Sprint updated",
  errorMessage: "Failed to update sprint",
  invalidateKeys: ({ data }) => [
    queryKeys.sprints.all(),
    queryKeys.sprints.detail(data.$id),
  ],
});
