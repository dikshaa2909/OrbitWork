import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetSprintsProps {
  workspaceId: string;
  projectId?: string | null;
}

export const useGetSprints = ({ workspaceId, projectId }: UseGetSprintsProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.sprints.list(workspaceId, projectId),
    queryFn: async () => {
      const response = await client.api.sprints.$get({
        query: {
          workspaceId,
          projectId: projectId ?? undefined,
        },
      });
      const { data } = await parseApiResponse<{
        data: Awaited<ReturnType<Awaited<ReturnType<typeof client.api.sprints.$get>>["json"]>>["data"];
      }>(response, "Failed to fetch sprints");
      return data;
    },
  });
};
