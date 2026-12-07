import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetProjectProps {
  projectId: string;
}

export const useGetProject = ({ projectId }: UseGetProjectProps) => {
  return useQuery({
    enabled: Boolean(projectId),
    queryKey: queryKeys.projects.detail(projectId),
    queryFn: async () => {
      const response = await client.api.projects[":projectId"].$get({
        param: { projectId },
      });
      const { data } = await parseApiResponse<{
        data: Awaited<ReturnType<Awaited<ReturnType<(typeof client.api.projects)[":projectId"]["$get"]>>["json"]>>["data"];
      }>(response, "Failed to fetch project");
      return data;
    },
  });
};
