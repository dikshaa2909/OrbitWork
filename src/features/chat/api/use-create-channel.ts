import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<typeof client.api.chat.channels.$post, 200>;
type RequestType = InferRequestType<typeof client.api.chat.channels.$post>;

export const useCreateChannel = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ json }) => {
    const response = await client.api.chat.channels.$post({ json });
    return parseApiResponse<ResponseType>(response, "Failed to create channel");
  },
  successMessage: "Channel created",
  errorMessage: "Failed to create channel",
  invalidateKeys: (_, variables) => [
    queryKeys.chat.channels(variables.json.workspaceId),
  ],
});
