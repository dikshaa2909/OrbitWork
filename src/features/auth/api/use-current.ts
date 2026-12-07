import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

export const useCurrent = () => {
  return useQuery({
    queryKey: queryKeys.auth.current(),
    queryFn: async () => {
      const response = await client.api.auth.current.$get();
      if (response.status === 401) {
        return null;
      }
      const { data } = await parseApiResponse<{
        data: Awaited<ReturnType<Awaited<ReturnType<typeof client.api.auth.current.$get>>["json"]>>["data"];
      }>(response, "Failed to load current user");
      return data;
    },
  });
};
