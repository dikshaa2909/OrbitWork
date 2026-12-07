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
    info: (workspaceId: string) => ["workspace-info", workspaceId] as const,
    analyticsRoot: () => ["workspace-analytics"] as const,
    analytics: (workspaceId: string) => ["workspace-analytics", workspaceId] as const,
    invites: (workspaceId: string) => ["invites", workspaceId] as const,
    bootstrapAll: () => ["workspace-bootstrap"] as const,
    bootstrapRoot: (workspaceId: string) =>
      ["workspace-bootstrap", workspaceId] as const,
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
    all: () => ["members"] as const,
    list: (workspaceId: string) => ["members", workspaceId] as const,
    currentAll: () => ["current-member"] as const,
    current: (workspaceId: string) => ["current-member", workspaceId] as const,
    effectivePermissionsAll: () => ["effective-permissions"] as const,
    effectivePermissions: (workspaceId: string, projectId?: string) =>
      projectId
        ? (["effective-permissions", workspaceId, projectId] as const)
        : (["effective-permissions", workspaceId] as const),
  },
  projects: {
    all: () => ["projects"] as const,
    list: (workspaceId: string) => ["projects", workspaceId] as const,
    detail: (projectId: string) => ["project", projectId] as const,
    analyticsRoot: () => ["project-analytics"] as const,
    analytics: (projectId: string) => ["project-analytics", projectId] as const,
    members: (projectId: string) => ["project-members", projectId] as const,
  },
  tasks: {
    all: () => ["tasks"] as const,
    detail: (taskId: string) => ["task", taskId] as const,
    list: (params: Record<string, unknown>) => ["tasks", params] as const,
    comments: (taskId: string) => ["comments", taskId] as const,
    activity: (taskId: string) => ["activity", taskId] as const,
    links: (taskId: string) => ["task-links", taskId] as const,
  },
  sprints: {
    all: () => ["sprints"] as const,
    detail: (sprintId: string) => ["sprint", sprintId] as const,
    list: (workspaceId: string, projectId?: string | null) =>
      projectId
        ? (["sprints", workspaceId, projectId] as const)
        : (["sprints", workspaceId] as const),
  },
  roles: {
    all: () => ["roles"] as const,
    list: (workspaceId: string) => ["roles", workspaceId] as const,
    auditLogsAll: () => ["role-audit-logs"] as const,
    auditLogs: (workspaceId: string, limit?: number) =>
      ["role-audit-logs", workspaceId, limit] as const,
  },
  teams: {
    all: () => ["teams"] as const,
    list: (workspaceId: string) => ["teams", workspaceId] as const,
    hierarchyAll: () => ["hierarchy"] as const,
    hierarchy: (workspaceId: string) => ["hierarchy", workspaceId] as const,
    members: (teamId: string) => ["team-members", teamId] as const,
  },
  accessRequests: {
    all: () => ["access-requests"] as const,
    mineAll: () => ["access-requests", "mine"] as const,
    mine: (workspaceId: string) =>
      ["access-requests", "mine", workspaceId] as const,
    reviewAll: () => ["access-requests", "review"] as const,
    review: (workspaceId: string, status = "all") =>
      ["access-requests", "review", workspaceId, status] as const,
  },
  inviteLinks: {
    all: () => ["invite-links"] as const,
    list: (workspaceId: string) => ["invite-links", workspaceId] as const,
    lookup: (code: string) => ["invite-link", "lookup", code] as const,
  },
  notifications: {
    all: () => ["notifications"] as const,
    list: (workspaceId?: string, read?: string) =>
      ["notifications", workspaceId, read || "all"] as const,
  },
  chat: {
    channelsAll: () => ["chat-channels"] as const,
    channels: (workspaceId: string) => ["chat-channels", workspaceId] as const,
    messagesAll: () => ["chat-messages"] as const,
    channelMessages: (channelId: string) =>
      ["chat-messages", channelId] as const,
    messages: (channelId: string, parentMessageId?: string) =>
      ["chat-messages", channelId, parentMessageId || "root"] as const,
  },
  college: {
    personaAll: () => ["college-persona"] as const,
    persona: (workspaceId: string) => ["college-persona", workspaceId] as const,
    batchesAll: () => ["college-batches"] as const,
    batches: (workspaceId: string) => ["college-batches", workspaceId] as const,
    teamsAll: () => ["college-teams"] as const,
    teams: (batchId: string) => ["college-teams", batchId] as const,
    batchOverviewAll: () => ["college-batch-overview"] as const,
    batchOverview: (batchId: string) =>
      ["college-batch-overview", batchId] as const,
    studentGroupAll: () => ["college-student-group"] as const,
    studentGroup: (workspaceId: string) =>
      ["college-student-group", workspaceId] as const,
    guideGroupsAll: () => ["college-guide-groups"] as const,
    guideGroups: (workspaceId: string) =>
      ["college-guide-groups", workspaceId] as const,
    guideDashboardAll: () => ["college-guide-dashboard"] as const,
    guideDashboard: (workspaceId: string) =>
      ["college-guide-dashboard", workspaceId] as const,
    pendingTasksAll: () => ["college-guide-pending-tasks"] as const,
    pendingTasks: (workspaceId: string, batchId?: string) =>
      ["college-guide-pending-tasks", workspaceId, batchId] as const,
    guideSubmissionsAll: () => ["guide-submissions"] as const,
    guideSubmissions: (workspaceId?: string | null, batchId?: string | null) =>
      ["guide-submissions", workspaceId || null, batchId || null] as const,
    milestonesAll: () => ["college-milestones"] as const,
    milestones: (batchId: string) => ["college-milestones", batchId] as const,
    teamMilestonesAll: () => ["team-milestones"] as const,
    teamMilestones: (teamId: string) => ["team-milestones", teamId] as const,
    hodMilestoneOverviewAll: () => ["hod-milestone-overview"] as const,
    hodMilestoneOverview: (batchId: string) =>
      ["hod-milestone-overview", batchId] as const,
    submissionRubricsAll: () => ["college-submission-rubrics"] as const,
    submissionRubrics: (submissionId: string) =>
      ["college-submission-rubrics", submissionId] as const,
  },
} as const;
