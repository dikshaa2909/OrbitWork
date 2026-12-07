import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetInvitesProps {
  workspaceId: string;
}

export const useGetInvites = ({ workspaceId }: UseGetInvitesProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.workspaces.invites(workspaceId),
    queryFn: async () => {
      const response = await client.api.workspaces[":workspaceId"].invites.$get({
        param: { workspaceId },
      });
      const { data } = await parseApiResponse<{
        data: Awaited<ReturnType<Awaited<ReturnType<(typeof client.api.workspaces)[":workspaceId"]["invites"]["$get"]>>["json"]>>["data"];
      }>(response, "Failed to fetch invitations");
      return data;
    },
  });
};
