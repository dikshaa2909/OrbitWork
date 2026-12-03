import { cache } from "react";

import { getCurrent } from "@/features/auth/queries";
import { Workspace } from "@/features/workspaces/types";
import { WorkspaceBootstrapData } from "@/features/workspaces/api/use-workspace-bootstrap";
import { resolveCollegePersona } from "@/lib/college/persona";
import { resolveWorkspaceMemberProfile } from "@/lib/permissions/server";
import { getAdminDatabases } from "@/lib/supabase";

/**
 * Server-side workspace bootstrap resolver (per-request cached via React `cache`).
 * Uses the signed `@supabase/ssr` / cookie session via `getCurrent()` and resolves
 * workspace, member (`public.members.id` TEXT), role capabilities, and academic persona
 * in parallel for TanStack Query v5 `HydrationBoundary` dehydration.
 */
export const getWorkspaceBootstrapServer = cache(
  async (workspaceId: string): Promise<WorkspaceBootstrapData | null> => {
    if (!workspaceId) return null;

    const user = await getCurrent();
    if (!user) return null;

    const databases = getAdminDatabases("workspace-bootstrap-ssr");
    const resolved = await resolveWorkspaceMemberProfile(
      databases,
      workspaceId,
      user.$id
    );

    if (!resolved) {
      return null;
    }

    const { workspace, member, profile, effectivePermissions } = resolved;
    const isCollege = workspace.type === "COLLEGE";

    const collegePersona = isCollege
      ? await resolveCollegePersona(profile, user.$id, databases)
      : null;

    const memberId = member.$id || member.id;
    const payload: WorkspaceBootstrapData = {
      workspace: workspace as Workspace,
      member: {
        ...member,
        id: memberId,
        $id: memberId,
        roleName: profile.role.name,
      },
      role: {
        id: profile.role.id,
        name: profile.role.name,
        level: profile.role.level,
        color: profile.role.color,
        isSystem: profile.role.isSystem,
      },
      permissions: effectivePermissions,
      isPreview: false,
      collegePersona: collegePersona ?? null,
    };

    // Strip undefined fields for strict RSC / TanStack Query dehydration serialization
    return JSON.parse(JSON.stringify(payload)) as WorkspaceBootstrapData;
  }
);
