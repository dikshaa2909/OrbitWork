import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetWorkspaceInfoProps {
  workspaceId: string;
}

export const useGetWorkspaceInfo = ({ workspaceId }: UseGetWorkspaceInfoProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.workspaces.info(workspaceId),
    queryFn: async () => {
      const response = await client.api.workspaces[":workspaceId"].info.$get({
        param: { workspaceId },
      });
      const { data } = await parseApiResponse<
        Extract<Awaited<ReturnType<Awaited<ReturnType<(typeof client.api.workspaces)[":workspaceId"]["info"]["$get"]>>["json"]>>, { data: unknown }>
      >(response, "Failed to fetch workspace info");
      return data;
    },
  });
};
