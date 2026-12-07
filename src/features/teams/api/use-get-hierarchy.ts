import { useQuery } from "@tanstack/react-query";
import { InferResponseType } from "hono";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type HierarchyResponse = InferResponseType<
  (typeof client.api.teams)["hierarchy"]["$get"],
  200
>;

interface UseGetHierarchyProps {
  workspaceId?: string;
}

export interface HierarchyMember {
  id: string;
  $id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  roleId: string | null;
  reportsToId: string | null;
}

export const useGetHierarchy = ({ workspaceId }: UseGetHierarchyProps = {}) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.teams.hierarchy(workspaceId || ""),
    queryFn: async () => {
      if (!workspaceId) return null;
      const response = await client.api.teams.hierarchy.$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<HierarchyResponse>(
        response,
        "Failed to fetch hierarchy"
      );
      return data;
    },
  });
};
