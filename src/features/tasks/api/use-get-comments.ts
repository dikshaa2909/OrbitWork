import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetCommentsProps {
  taskId: string;
}

export const useGetComments = ({ taskId }: UseGetCommentsProps) => {
  return useQuery({
    enabled: Boolean(taskId),
    queryKey: queryKeys.tasks.comments(taskId),
    queryFn: async () => {
      const response = await client.api.tasks[":taskId"].comments.$get({
        param: { taskId },
      });
      const { data } = await parseApiResponse<
        Extract<Awaited<ReturnType<Awaited<ReturnType<(typeof client.api.tasks)[":taskId"]["comments"]["$get"]>>["json"]>>, { data: unknown }>
      >(response, "Failed to fetch comments");
      return data;
    },
  });
};
