import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import { Message } from "../types";

interface UseGetMessagesProps {
  channelId?: string | null;
  parentMessageId?: string;
}

export const useGetMessages = ({
  channelId,
  parentMessageId,
}: UseGetMessagesProps) => {
  return useQuery({
    enabled: Boolean(channelId),
    queryKey: queryKeys.chat.messages(channelId || "", parentMessageId),
    queryFn: async () => {
      if (!channelId) return [];
      const response = await client.api.chat.channels[":channelId"].messages.$get({
        param: { channelId },
        query: parentMessageId ? { parentMessageId } : {},
      });
      const { data } = await parseApiResponse<{ data: Message[] }>(
        response,
        "Failed to fetch messages"
      );
      return data;
    },
    refetchInterval: 8000,
  });
};
