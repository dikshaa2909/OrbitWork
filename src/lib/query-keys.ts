/**
 * Centralized TanStack Query v5 key factory.
 * Guarantees server SSR prefetches (`dehydrate`) and client `useQuery` / `invalidateQueries`
 * always target identical keys across the entire application.
 */
export const queryKeys = {
  auth: {
    current: () => ["current"] as const,
  },
  workspaces: {
    all: () => ["workspaces"] as const,
    detail: (workspaceId: string) => ["workspace", workspaceId] as const,
    analytics: (workspaceId: string) => ["workspace-analytics", workspaceId] as const,
    bootstrap: (
      workspaceId: string,
      projectId = "",
      previewRoleId = ""
    ) =>
      [
        "workspace-bootstrap",
        workspaceId || "",
        projectId || "",
        previewRoleId || "",
      ] as const,
  },
  members: {
    list: (workspaceId: string) => ["members", workspaceId] as const,
    current: (workspaceId: string) => ["current-member", workspaceId] as const,
    effectivePermissions: (workspaceId: string, projectId?: string) =>
      projectId
        ? (["effective-permissions", workspaceId, projectId] as const)
        : (["effective-permissions", workspaceId] as const),
  },
  projects: {
    list: (workspaceId: string) => ["projects", workspaceId] as const,
    detail: (projectId: string) => ["project", projectId] as const,
    analytics: (projectId: string) => ["project-analytics", projectId] as const,
  },
  tasks: {
    all: () => ["tasks"] as const,
    detail: (taskId: string) => ["task", taskId] as const,
    list: (params: Record<string, unknown>) => ["tasks", params] as const,
  },
  sprints: {
    list: (projectId: string) => ["sprints", projectId] as const,
  },
  college: {
    persona: (workspaceId: string) => ["college-persona", workspaceId] as const,
    batches: (workspaceId: string) => ["college-batches", workspaceId] as const,
    teams: (workspaceId: string, batchId?: string) =>
      batchId
        ? (["college-teams", workspaceId, batchId] as const)
        : (["college-teams", workspaceId] as const),
    milestones: (workspaceId: string, batchId?: string) =>
      batchId
        ? (["college-milestones", workspaceId, batchId] as const)
        : (["college-milestones", workspaceId] as const),
    submissions: (workspaceId: string, batchId?: string) =>
      batchId
        ? (["college-submissions", workspaceId, batchId] as const)
        : (["college-submissions", workspaceId] as const),
    verificationQueue: (workspaceId: string) =>
      ["college-verification-queue", workspaceId] as const,
  },
  roles: {
    list: (workspaceId: string) => ["roles", workspaceId] as const,
  },
  notifications: {
    all: () => ["notifications"] as const,
  },
} as const;
