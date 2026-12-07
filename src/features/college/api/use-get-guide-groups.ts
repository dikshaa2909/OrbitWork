import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import type { AcademicTeam } from "../types";

interface UseGetGuideGroupsProps {
  workspaceId?: string;
}

export const useGetGuideGroups = ({ workspaceId }: UseGetGuideGroupsProps = {}) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.college.guideGroups(workspaceId || ""),
    queryFn: async () => {
      if (!workspaceId) return [];
      const res = await client.api.college.guide["my-groups"].$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<{ data: AcademicTeam[] }>(
        res,
        "Failed to fetch assigned guide groups"
      );
      return data;
    },
  });
};
