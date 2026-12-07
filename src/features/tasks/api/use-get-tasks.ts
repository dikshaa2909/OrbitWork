import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import { TaskStatus } from "../types";

interface UseGetTasksProps {
  workspaceId: string;
  projectId?: string | null;
  status?: TaskStatus | null;
  type?: string | null;
  priority?: string | null;
  sprintId?: string | null;
  search?: string | null;
  assigneeId?: string | null;
  dueDate?: string | null;
}

export const useGetTasks = ({
  workspaceId,
  projectId,
  status,
  type,
  priority,
  sprintId,
  search,
  assigneeId,
  dueDate,
}: UseGetTasksProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.tasks.list({
      workspaceId,
      projectId,
      status,
      type,
      priority,
      sprintId,
      search,
      assigneeId,
      dueDate,
    }),
    queryFn: async () => {
      const response = await client.api.tasks.$get({
        query: {
          workspaceId,
          projectId: projectId ?? undefined,
          status: status ?? undefined,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          type: (type as any) ?? undefined,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          priority: (priority as any) ?? undefined,
          sprintId: sprintId ?? undefined,
          assigneeId: assigneeId ?? undefined,
          search: search ?? undefined,
          dueDate: dueDate ?? undefined,
        },
      });

      const { data } = await parseApiResponse<{
        data: Awaited<ReturnType<Awaited<ReturnType<typeof client.api.tasks.$get>>["json"]>>["data"];
      }>(response, "Failed to fetch tasks");

      return data;
    },
    placeholderData: (previousData) => previousData,
  });
};
