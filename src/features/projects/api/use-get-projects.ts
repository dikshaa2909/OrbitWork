import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetProjectsProps {
  workspaceId: string;
  enabled?: boolean;
}

export const useGetProjects = ({
  workspaceId,
  enabled = true,
}: UseGetProjectsProps) => {
  return useQuery({
    enabled: Boolean(workspaceId) && enabled,
    queryKey: queryKeys.projects.list(workspaceId),
    queryFn: async () => {
      const response = await client.api.projects.$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<
        Extract<Awaited<ReturnType<Awaited<ReturnType<typeof client.api.projects.$get>>["json"]>>, { data: unknown }>
      >(response, "Failed to fetch projects");
      return data;
    },
  });
};
