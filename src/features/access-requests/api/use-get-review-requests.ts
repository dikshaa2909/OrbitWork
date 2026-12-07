import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetReviewRequestsProps {
  workspaceId: string;
  status?: "PENDING" | "APPROVED" | "DENIED" | "CANCELLED" | "EXPIRED";
}

export const useGetReviewRequests = ({
  workspaceId,
  status,
}: UseGetReviewRequestsProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.accessRequests.review(workspaceId, status || "all"),
    queryFn: async () => {
      const response = await client.api["access-requests"].review.$get({
        query: { workspaceId, status },
      });
      const { data } = await parseApiResponse<
        Extract<Awaited<ReturnType<Awaited<ReturnType<(typeof client.api)["access-requests"]["review"]["$get"]>>["json"]>>, { data: unknown }>
      >(response, "Failed to fetch access requests for review");
      return data;
    },
  });
};
