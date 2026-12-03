"use client";

import { useMemo } from "react";

import { useWorkspaceBootstrap } from "@/features/workspaces/api/use-workspace-bootstrap";
import { useWorkspaceId } from "@/features/workspaces/hooks/use-workspace-id";
import { MemberRole } from "@/features/members/types";

interface UseWorkspaceContextOptions {
  workspaceId?: string;
  projectId?: string;
  previewRoleId?: string;
}

/**
 * Single source of truth for workspace context, mode (DEFAULT/STARTUP vs COLLEGE),
 * member role, capability map, and hydration readiness (`isReady`).
 *
 * Interactive controls, Kanban drag handlers, navigation menus, and route guards MUST
 * check `isReady` (`isFetched && !isPlaceholderData`) before rendering mode-specific UI
 * or firing privileged actions.
 */
export const useWorkspaceContext = (options: UseWorkspaceContextOptions = {}) => {
  const paramWorkspaceId = useWorkspaceId();
  const workspaceId = options.workspaceId ?? paramWorkspaceId;

  const query = useWorkspaceBootstrap({
    workspaceId: workspaceId || undefined,
    projectId: options.projectId,
    previewRoleId: options.previewRoleId,
  });

  return useMemo(() => {
    const data = query.data ?? null;
    const workspace = data?.workspace ?? null;
    const member = data?.member ?? null;
    const role = data?.role ?? null;
    const permissions = data?.permissions ?? {};
    const collegePersona = data?.collegePersona ?? null;

    const isCollege = workspace?.type === "COLLEGE";
    const isStartup = Boolean(workspace && workspace.type !== "COLLEGE");
    const isDefault = isStartup;

    const persona = collegePersona?.persona ?? null;
    const isHod = Boolean(isCollege && collegePersona?.isHod);
    const isGuide = Boolean(isCollege && collegePersona?.isGuide);
    const isTeamLead = Boolean(isCollege && collegePersona?.isTeamLead);
    const isStudent = Boolean(
      isCollege && (collegePersona?.isStudent || collegePersona?.isTeamLead)
    );

    const isAdmin = Boolean(
      member?.role === MemberRole.ADMIN ||
        (role && role.level <= 1)
    );
    const isOwner = Boolean(
      (role?.isSystem && role?.level === 0) ||
        (workspace && member && workspace.userId === member.userId)
    );

    const isReady = Boolean(
      workspaceId &&
        query.isFetched &&
        !query.isPlaceholderData &&
        !query.isLoading
    );

    const can = (permissionKey: string): boolean => {
      if (!isReady || !data) return false;
      if (isOwner) return true;
      return Boolean(permissions[permissionKey]);
    };

    return {
      workspaceId,
      data,
      workspace,
      member,
      role,
      permissions,
      isPreview: Boolean(data?.isPreview),
      collegePersona,
      persona,
      isCollege,
      isStartup,
      isDefault,
      isHod,
      isGuide,
      isTeamLead,
      isStudent,
      isAdmin,
      isOwner,
      isLoading: query.isLoading,
      isFetching: query.isFetching,
      isFetched: query.isFetched,
      isPlaceholderData: query.isPlaceholderData,
      isReady,
      error: query.error,
      refetch: query.refetch,
      can,
    };
  }, [
    workspaceId,
    query.data,
    query.isLoading,
    query.isFetching,
    query.isFetched,
    query.isPlaceholderData,
    query.error,
    query.refetch,
  ]);
};
