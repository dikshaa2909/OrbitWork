"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getSupabaseBrowserClient } from "@/lib/oauth";
import { queryKeys } from "@/lib/query-keys";
import { useGetMessages } from "../api/use-get-messages";
import { Message } from "../types";

interface UseChatMessagesProps {
  channelId?: string | null;
  parentMessageId?: string;
}

export const useChatMessages = ({
  channelId,
  parentMessageId,
}: UseChatMessagesProps) => {
  const queryClient = useQueryClient();
  const messagesQuery = useGetMessages({ channelId, parentMessageId });

  const messageIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const ids = new Set<string>();
    for (const msg of (messagesQuery.data || []) as Message[]) {
      if (msg.id) ids.add(msg.id);
    }
    messageIdsRef.current = ids;
  }, [messagesQuery.data]);

  useEffect(() => {
    if (!channelId) return;

    const supabase = getSupabaseBrowserClient();

    const channel = supabase
      .channel(`chat:messages:${channelId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "messages",
          filter: `channel_id=eq.${channelId}`,
        },
        () => {
          queryClient.invalidateQueries({
            queryKey: queryKeys.chat.channelMessages(channelId),
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "message_reactions",
        },
        (payload) => {
          // Scope global reaction events strictly to messages loaded in this channel
          const msgId =
            (payload.new as { message_id?: string } | null)?.message_id ||
            (payload.old as { message_id?: string } | null)?.message_id;
          if (!msgId || !messageIdsRef.current.has(msgId)) {
            return;
          }
          queryClient.invalidateQueries({
            queryKey: queryKeys.chat.channelMessages(channelId),
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [channelId, queryClient]);

  return {
    ...messagesQuery,
    messages: (messagesQuery.data || []) as Message[],
  };
};
