import { useQuery } from "@tanstack/react-query";
import { InferResponseType } from "hono";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseGetProjectAnalyticsProps {
  projectId: string;
}

export type ProjectAnalyticsResponseType = InferResponseType<
  (typeof client.api.projects)[":projectId"]["analytics"]["$get"],
  200
>;

export const useGetProjectAnalytics = ({
  projectId,
}: UseGetProjectAnalyticsProps) => {
  return useQuery({
    enabled: Boolean(projectId),
    queryKey: queryKeys.projects.analytics(projectId),
    queryFn: async () => {
      const response = await client.api.projects[":projectId"].analytics.$get({
        param: { projectId },
      });
      const { data } = await parseApiResponse<ProjectAnalyticsResponseType>(
        response,
        "Failed to fetch project analytics"
      );
      return data;
    },
  });
};
