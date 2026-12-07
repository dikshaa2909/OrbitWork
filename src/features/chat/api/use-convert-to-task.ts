import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.chat.messages)[":messageId"]["convert-to-task"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.chat.messages)[":messageId"]["convert-to-task"]["$post"]
>;

export const useConvertToTask = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.chat.messages[":messageId"]["convert-to-task"].$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(response, "Failed to convert to task");
  },
  successMessage: "Task created from message",
  errorMessage: "Failed to convert message to task",
  invalidateKeys: [queryKeys.tasks.all(), queryKeys.chat.messagesAll()],
});
