import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetTaskProps {
  taskId: string;
}

export const useGetTask = ({ taskId }: UseGetTaskProps) => {
  return useQuery({
    enabled: Boolean(taskId),
    queryKey: queryKeys.tasks.detail(taskId),
    queryFn: async () => {
      const response = await client.api.tasks[":taskId"].$get({
        param: { taskId },
      });
      const { data } = await parseApiResponse<
        Extract<Awaited<ReturnType<Awaited<ReturnType<(typeof client.api.tasks)[":taskId"]["$get"]>>["json"]>>, { data: unknown }>
      >(response, "Failed to fetch task");
      return data;
    },
  });
};
