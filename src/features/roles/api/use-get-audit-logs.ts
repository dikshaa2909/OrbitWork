import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import { PermissionAuditLog } from "../types";

interface UseGetAuditLogsProps {
  workspaceId?: string;
  limit?: number;
}

export const useGetAuditLogs = ({
  workspaceId,
  limit = 50,
}: UseGetAuditLogsProps = {}) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.roles.auditLogs(workspaceId || "", limit),
    queryFn: async () => {
      if (!workspaceId) return [];
      const response = await client.api.roles.audit.$get({
        query: { workspaceId, limit: limit.toString() },
      });
      const { data } = await parseApiResponse<{ data: PermissionAuditLog[] }>(
        response,
        "Failed to fetch audit logs"
      );
      return data;
    },
  });
};
