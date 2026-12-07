import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetInviteLinksProps {
  workspaceId: string;
}

export const useGetInviteLinks = ({ workspaceId }: UseGetInviteLinksProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.inviteLinks.list(workspaceId),
    queryFn: async () => {
      const response = await client.api["invite-links"].$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<
        Extract<Awaited<ReturnType<Awaited<ReturnType<(typeof client.api)["invite-links"]["$get"]>>["json"]>>, { data: unknown }>
      >(response, "Failed to fetch invite links");
      return data;
    },
  });
};
