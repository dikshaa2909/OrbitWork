import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<(typeof client.api.sprints)["$post"], 200>;
type RequestType = InferRequestType<(typeof client.api.sprints)["$post"]>;

export const useCreateSprint = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ json }) => {
    const response = await client.api.sprints.$post({ json });
    return parseApiResponse<ResponseType>(response, "Failed to create sprint");
  },
  successMessage: "Sprint created",
  errorMessage: "Failed to create sprint",
  invalidateKeys: [queryKeys.sprints.all()],
});
