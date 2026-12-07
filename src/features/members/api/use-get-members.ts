import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetMembersProps {
  workspaceId: string;
}

export const useGetMembers = ({ workspaceId }: UseGetMembersProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.members.list(workspaceId),
    queryFn: async () => {
      const response = await client.api.members.$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<{
        data: Awaited<ReturnType<Awaited<ReturnType<typeof client.api.members.$get>>["json"]>>["data"];
      }>(response, "Failed to fetch members");
      return data;
    },
  });
};
