import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import { Channel } from "../types";

interface UseGetChannelsProps {
  workspaceId?: string;
}

export const useGetChannels = ({ workspaceId }: UseGetChannelsProps = {}) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.chat.channels(workspaceId || ""),
    queryFn: async () => {
      if (!workspaceId) return [];
      const response = await client.api.chat.channels.$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<{ data: Channel[] }>(
        response,
        "Failed to fetch channels"
      );
      return data;
    },
  });
};
