import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetActivityProps {
  taskId: string;
}

export const useGetActivity = ({ taskId }: UseGetActivityProps) => {
  return useQuery({
    enabled: Boolean(taskId),
    queryKey: queryKeys.tasks.activity(taskId),
    queryFn: async () => {
      const response = await client.api.tasks[":taskId"].activity.$get({
        param: { taskId },
      });
      const { data } = await parseApiResponse<
        Extract<Awaited<ReturnType<Awaited<ReturnType<(typeof client.api.tasks)[":taskId"]["activity"]["$get"]>>["json"]>>, { data: unknown }>
      >(response, "Failed to fetch activity log");
      return data;
    },
  });
};
