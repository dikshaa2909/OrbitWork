import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.chat.messages)[":messageId"]["reactions"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.chat.messages)[":messageId"]["reactions"]["$post"]
>;

export const useToggleReaction = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.chat.messages[":messageId"].reactions.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(response, "Failed to toggle reaction");
  },
  errorMessage: "Failed to add reaction",
  invalidateKeys: [queryKeys.chat.messagesAll()],
});
