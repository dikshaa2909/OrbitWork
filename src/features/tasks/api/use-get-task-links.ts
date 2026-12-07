import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetTaskLinksProps {
  taskId: string;
}

export const useGetTaskLinks = ({ taskId }: UseGetTaskLinksProps) => {
  return useQuery({
    enabled: Boolean(taskId),
    queryKey: queryKeys.tasks.links(taskId),
    queryFn: async () => {
      const response = await client.api.tasks[":taskId"].links.$get({
        param: { taskId },
      });
      const { data } = await parseApiResponse<
        Extract<Awaited<ReturnType<Awaited<ReturnType<(typeof client.api.tasks)[":taskId"]["links"]["$get"]>>["json"]>>, { data: unknown }>
      >(response, "Failed to fetch task links");
      return data;
    },
  });
};
