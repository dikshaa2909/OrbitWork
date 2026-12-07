import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import type { GuideSubmissionItem } from "../types";

interface UseGetGuideSubmissionsProps {
  workspaceId?: string;
  batchId?: string | null;
}

export const useGetGuideSubmissions = ({
  workspaceId,
  batchId,
}: UseGetGuideSubmissionsProps) => {
  return useQuery({
    enabled: Boolean(workspaceId || batchId),
    queryKey: queryKeys.college.guideSubmissions(workspaceId, batchId),
    queryFn: async (): Promise<GuideSubmissionItem[]> => {
      if (workspaceId) {
        const res = await client.api.college.workspaces[":workspaceId"]["guide-submissions"].$get({
          param: { workspaceId },
          query: { batchId: batchId || undefined },
        });
        const { data } = await parseApiResponse<{ data: GuideSubmissionItem[] }>(
          res,
          "Failed to fetch guide group submissions"
        );
        return data || [];
      }

      if (batchId) {
        const res = await client.api.college.batches[":batchId"]["guide-submissions"].$get({
          param: { batchId },
        });
        const { data } = await parseApiResponse<{ data: GuideSubmissionItem[] }>(
          res,
          "Failed to fetch guide group submissions"
        );
        return data || [];
      }

      return [];
    },
  });
};
