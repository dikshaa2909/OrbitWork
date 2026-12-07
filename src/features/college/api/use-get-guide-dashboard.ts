import { useQuery } from "@tanstack/react-query";
import { InferResponseType } from "hono";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type GuideDashboardResponse = InferResponseType<
  (typeof client.api.college)["guide"]["dashboard"]["$get"],
  200
>;

interface UseGetGuideDashboardProps {
  workspaceId: string;
}

export const useGetGuideDashboard = ({ workspaceId }: UseGetGuideDashboardProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.college.guideDashboard(workspaceId),
    queryFn: async () => {
      const res = await client.api.college.guide.dashboard.$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<GuideDashboardResponse>(
        res,
        "Failed to fetch guide dashboard"
      );
      return data;
    },
  });
};
