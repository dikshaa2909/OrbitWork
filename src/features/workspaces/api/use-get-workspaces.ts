import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

export const useGetWorkspaces = () => {
  return useQuery({
    queryKey: queryKeys.workspaces.all(),
    queryFn: async () => {
      const response = await client.api.workspaces.$get();
      const { data } = await parseApiResponse<{
        data: Awaited<ReturnType<Awaited<ReturnType<typeof client.api.workspaces.$get>>["json"]>>["data"];
      }>(response, "Failed to fetch workspaces");
      return data;
    },
  });
};
