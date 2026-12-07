import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import { Member } from "@/features/members/types";
import { Role } from "@/features/roles/types";

interface UseGetProjectMembersProps {
  projectId?: string;
}

export interface ProjectMemberOverride {
  id: string;
  projectId: string;
  memberId: string;
  roleId: string | null;
  created_at: string;
  member?: Member | null;
  role?: Role | null;
}

export const useGetProjectMembers = ({
  projectId,
}: UseGetProjectMembersProps = {}) => {
  return useQuery({
    enabled: Boolean(projectId),
    queryKey: queryKeys.projects.members(projectId || ""),
    queryFn: async () => {
      if (!projectId) return [];
      const response = await client.api.projects[":projectId"].members.$get({
        param: { projectId },
      });
      const { data } = await parseApiResponse<{ data: ProjectMemberOverride[] }>(
        response,
        "Failed to fetch project members"
      );
      return data;
    },
  });
};
