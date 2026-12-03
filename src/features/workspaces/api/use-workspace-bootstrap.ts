import { useQuery } from "@tanstack/react-query";
import { client } from "@/lib/rpc";
import { queryKeys } from "@/lib/query-keys";
import type { Workspace } from "../types";
import type { Member } from "@/features/members/types";
import type { CollegePersonaResponse } from "@/features/college/api/use-get-college-persona";

export interface WorkspaceBootstrapRole {
  id?: string;
  name: string;
  level: number;
  color?: string;
  isSystem: boolean;
}

export interface WorkspaceBootstrapData {
  workspace: Workspace;
  member: Member & { id: string; $id: string; roleName: string };
  role: WorkspaceBootstrapRole;
  permissions: Record<string, boolean>;
  isPreview: boolean;
  collegePersona: CollegePersonaResponse | null;
}

interface UseWorkspaceBootstrapProps {
  workspaceId?: string;
  projectId?: string;
  previewRoleId?: string;
}

export const useWorkspaceBootstrap = ({
  workspaceId,
  projectId,
  previewRoleId,
}: UseWorkspaceBootstrapProps = {}) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.workspaces.bootstrap(workspaceId || "", projectId || "", previewRoleId || ""),
    queryFn: async (): Promise<WorkspaceBootstrapData | null> => {
      if (!workspaceId) return null;

      const response = await client.api.workspaces[":workspaceId"].bootstrap.$get({
        param: { workspaceId },
        query: {
          projectId: projectId || undefined,
          previewRoleId: previewRoleId || undefined,
        },
      });

      if (!response.ok) {
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          return null;
        }
        throw new Error("Failed to bootstrap workspace context");
      }

      const { data } = await response.json();
      return data as unknown as WorkspaceBootstrapData;
    },
    staleTime: 30_000,
  });
};
