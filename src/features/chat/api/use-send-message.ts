import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.chat.channels)[":channelId"]["messages"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.chat.channels)[":channelId"]["messages"]["$post"]
>;

export const useSendMessage = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.chat.channels[":channelId"].messages.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(response, "Failed to send message");
  },
  errorMessage: "Failed to send message",
  invalidateKeys: (_, variables) => [
    queryKeys.chat.channelMessages(variables.param.channelId),
  ],
});
