import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import { Role } from "../types";

interface UseGetRolesProps {
  workspaceId?: string;
}

export const useGetRoles = ({ workspaceId }: UseGetRolesProps = {}) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.roles.list(workspaceId || ""),
    queryFn: async () => {
      if (!workspaceId) return [];
      const response = await client.api.roles.$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<{ data: Role[] }>(
        response,
        "Failed to fetch roles"
      );
      return data;
    },
  });
};
