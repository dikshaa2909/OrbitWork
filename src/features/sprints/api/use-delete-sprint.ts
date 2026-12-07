import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.sprints)[":sprintId"]["$delete"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.sprints)[":sprintId"]["$delete"]
>;

export const useDeleteSprint = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param }) => {
    const response = await client.api.sprints[":sprintId"].$delete({ param });
    return parseApiResponse<ResponseType>(response, "Failed to delete sprint");
  },
  successMessage: "Sprint deleted",
  errorMessage: "Failed to delete sprint",
  invalidateKeys: [queryKeys.sprints.all()],
});
