import { z } from "zod";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";

import { Member } from "@/features/members/types";
import { Project } from "@/features/projects/types";

import { getAdminDatabases, ID, Query } from "@/lib/supabase";
import { deny, verifyWorkspaceMemberId, withWorkspaceAuth } from "@/lib/auth-middleware";
import { can } from "@/lib/permissions/engine";
import { hydrateWorkspaceMembers } from "@/lib/permissions/server";
import { sanitizeHtml } from "@/lib/sanitize";
import { enforceCollegeTaskGate } from "./college-gate";
import {
  ACADEMIC_TEAM_MEMBERS_ID,
  ACADEMIC_TEAMS_ID,
  COMMENTS_ID,
  DATABASE_ID,
  LABELS_ID,
  MEMBERS_ID,
  PROJECTS_ID,
  SPRINTS_ID,
  TASK_ACTIVITY_ID,
  TASK_LINKS_ID,
  TASKS_ID,
  TEAM_GUIDES_ID,
} from "@/config";

import {
  Comment,
  Label,
  Task,
  TaskActivity,
  TaskLink,
  TaskPriority,
  TaskStatus,
  TaskType,
} from "../types";
import {
  createCommentSchema,
  createLabelSchema,
  createTaskLinkSchema,
  createTaskSchema,
  updateTaskSchema,
} from "../schemas";

const app = new Hono()
  .delete("/:taskId", withWorkspaceAuth({ resource: "task" }), async (c) => {
    const databases = c.get("databases");
    const profile = c.get("permissionProfile");
    const task = c.get("resolvedResource") as Task;
    const { taskId } = c.req.param();

    const allowed = can(profile, "tasks:delete.any", {
      projectId: task.projectId,
      resource: { reporterId: task.reporterId, assigneeId: task.assigneeId },
    });

    if (!allowed) {
      return deny(c, "tasks:delete.any");
    }

    await databases.deleteDocument(DATABASE_ID, TASKS_ID, taskId);

    return c.json({ data: { $id: task.$id, id: task.$id } });
  })
  .get(
    "/",
    zValidator(
      "query",
      z.object({
        workspaceId: z.string(),
        projectId: z.string().nullish(),
        assigneeId: z.string().nullish(),
        status: z.nativeEnum(TaskStatus).nullish(),
        type: z.nativeEnum(TaskType).nullish(),
        priority: z.nativeEnum(TaskPriority).nullish(),
        sprintId: z.string().nullish(),
        parentId: z.string().nullish(),
        search: z.string().nullish(),
        dueDate: z.string().nullish(),
      })
    ),
    withWorkspaceAuth(),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");

      const {
        workspaceId,
        projectId,
        status,
        type,
        priority,
        sprintId,
        parentId,
        search,
        assigneeId,
        dueDate,
      } = c.req.valid("query");

      const query = [
        Query.equal("workspaceId", workspaceId),
        Query.orderDesc("created_at"),
      ];

      if (projectId) {
        query.push(Query.equal("projectId", projectId));
      }

      if (status) {
        query.push(Query.equal("status", status));
      }

      if (type) {
        query.push(Query.equal("type", type));
      }

      if (priority) {
        query.push(Query.equal("priority", priority));
      }

      if (sprintId) {
        query.push(Query.equal("sprintId", sprintId));
      }

      if (parentId) {
        query.push(Query.equal("parentId", parentId));
      }

      if (assigneeId) {
        query.push(Query.equal("assigneeId", assigneeId));
      }

      if (dueDate) {
        query.push(Query.equal("dueDate", dueDate));
      }

      if (search) {
        query.push(Query.search("name", search));
      }

      // Scope to assigned tasks if member cannot view all tasks
      if (!can(profile, "tasks:view.all", { projectId: projectId || undefined })) {
        query.push(Query.equal("assigneeId", profile.id));
      }

      const tasks = await databases.listDocuments<Task>(
        DATABASE_ID,
        TASKS_ID,
        query
      );

      const uniqueProjectIds = Array.from(new Set(tasks.documents.map((t) => t.projectId).filter(Boolean)));
      const uniqueAssigneeIds = Array.from(new Set(tasks.documents.map((t) => t.assigneeId).filter(Boolean)));

      const [projects, members] = await Promise.all([
        uniqueProjectIds.length > 0
          ? databases.listDocuments<Project>(DATABASE_ID, PROJECTS_ID, [Query.contains("id", uniqueProjectIds)])
          : { total: 0, documents: [] as Project[] },
        uniqueAssigneeIds.length > 0
          ? databases.listDocuments<Member>(DATABASE_ID, MEMBERS_ID, [Query.contains("id", uniqueAssigneeIds)])
          : { total: 0, documents: [] as Member[] },
      ]);

      const assignees = await hydrateWorkspaceMembers(members.documents);

      const populatedTasks = tasks.documents.map((task) => {
        const project = projects.documents.find(
          (p) => p.$id === task.projectId || p.id === task.projectId
        );
        const assignee = assignees.find(
          (a) => a.$id === task.assigneeId || a.id === task.assigneeId
        );

        return {
          ...task,
          project: project!,
          assignee: assignee!,
        };
      });

      return c.json({
        data: {
          ...tasks,
          documents: populatedTasks,
        },
      });
    }
  )
  .post(
    "/",
    zValidator("json", createTaskSchema),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const workspace = c.get("workspace");
      const profile = c.get("permissionProfile");
      const {
        name,
        status,
        workspaceId,
        projectId,
        dueDate,
        assigneeId,
        description,
        type,
        priority,
        parentId,
        storyPoints,
        estimatedHours,
        sprintId,
      } = c.req.valid("json");

      if (!can(profile, "tasks:create", { projectId })) {
        return deny(c, "tasks:create");
      }

      // Verify project belongs to the authenticated workspace
      const projectDoc = await databases
        .getDocument<Project>(DATABASE_ID, PROJECTS_ID, projectId)
        .catch(() => null);
      if (!projectDoc || projectDoc.workspaceId !== workspaceId) {
        return c.json({ error: "Project does not belong to this workspace" }, 400);
      }

      if (parentId) {
        const parentTask = await databases
          .getDocument<Task>(DATABASE_ID, TASKS_ID, parentId)
          .catch(() => null);
        if (!parentTask || parentTask.workspaceId !== workspaceId) {
          return c.json({ error: "Parent task does not belong to this workspace" }, 400);
        }
      }

      if (sprintId) {
        const sprintDoc = await databases
          .getDocument<{ workspaceId: string }>(DATABASE_ID, SPRINTS_ID, sprintId)
          .catch(() => null);
        if (!sprintDoc || sprintDoc.workspaceId !== workspaceId) {
          return c.json({ error: "Sprint does not belong to this workspace" }, 400);
        }
      }

      // Verify assigneeId is a valid public.members.id (TEXT) in this workspace (never raw auth.users UUID)
      let resolvedAssigneeId = assigneeId;
      if (assigneeId && assigneeId !== "UNASSIGNED") {
        const validMember = await verifyWorkspaceMemberId(databases, workspaceId, assigneeId);
        if (!validMember) {
          return c.json({ error: "Invalid assignee: must be a member ID in this workspace" }, 400);
        }
        resolvedAssigneeId = validMember.$id || validMember.id;
      }

      // Enforce student DONE -> IN_REVIEW gatekeeper on task creation as well
      const gateDecision = await enforceCollegeTaskGate({
        databases,
        workspace,
        profile,
        projectId,
        requestedStatus: status,
      });

      const highestPositionTask = await databases.listDocuments<Task>(
        DATABASE_ID,
        TASKS_ID,
        [
          Query.equal("status", gateDecision.status),
          Query.equal("workspaceId", workspaceId),
          Query.orderAsc("position"),
          Query.limit(1),
        ]
      );

      const newPosition =
        highestPositionTask.documents.length > 0
          ? highestPositionTask.documents[0].position + 1000
          : 1000;

      // Ensure a valid ISO dueDate is always present to fulfill Postgres NOT NULL constraint
      const fallbackDueDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      let finalDueDate: string;
      if (dueDate) {
        if (dueDate instanceof Date) {
          finalDueDate = dueDate.toISOString();
        } else if (typeof dueDate === "string") {
          const parsed = new Date(dueDate);
          finalDueDate = isNaN(parsed.getTime()) ? fallbackDueDate : parsed.toISOString();
        } else {
          finalDueDate = fallbackDueDate;
        }
      } else {
        finalDueDate = fallbackDueDate;
      }

      const sanitizedDescription = description ? sanitizeHtml(description) : null;

      const task = await databases.createDocument<Task>(
        DATABASE_ID,
        TASKS_ID,
        ID.unique(),
        {
          name,
          workspaceId,
          projectId,
          dueDate: finalDueDate,
          assigneeId: resolvedAssigneeId,
          position: newPosition,
          description: sanitizedDescription,
          type: type || TaskType.TASK,
          priority: priority || TaskPriority.MEDIUM,
          parentId: parentId || null,
          reporterId: profile.id,
          storyPoints: storyPoints || null,
          estimatedHours: estimatedHours || null,
          sprintId: sprintId || null,
          ...gateDecision.gateFields,
        }
      );

      // Record activity
      try {
        await databases.createDocument(
          DATABASE_ID,
          TASK_ACTIVITY_ID,
          ID.unique(),
          {
            taskId: task.$id,
            memberId: profile.id,
            action: "CREATED",
            field: null,
            oldValue: null,
            newValue: task.name,
          }
        );
      } catch {
        // Activity log optional fallback
      }

      return c.json({ data: task });
    }
  )
  .patch(
    "/:taskId",
    zValidator("json", updateTaskSchema),
    withWorkspaceAuth({ resource: "task", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const workspace = c.get("workspace");
      const profile = c.get("permissionProfile");
      const existingTask = c.get("resolvedResource") as Task;
      const updates = c.req.valid("json");
      const { taskId } = c.req.param();

      const canEdit = can(profile, "tasks:edit.any", {
        projectId: existingTask.projectId,
        resource: {
          reporterId: existingTask.reporterId,
          assigneeId: existingTask.assigneeId,
        },
      });

      if (!canEdit) {
        return deny(c, "tasks:edit.any");
      }

      const payload: Record<string, unknown> = {};
      if (updates.name !== undefined) payload.name = updates.name;
      if (updates.status !== undefined) {
        const targetProjectId = updates.projectId ?? existingTask.projectId;
        const gate = await enforceCollegeTaskGate({
          databases,
          workspace,
          profile,
          projectId: targetProjectId,
          requestedStatus: updates.status,
        });
        Object.assign(payload, gate.gateFields);
      }
      if (updates.description !== undefined) {
        payload.description = updates.description ? sanitizeHtml(updates.description) : updates.description;
      }
      if (updates.projectId !== undefined) {
        const targetProject = await databases
          .getDocument<Project>(DATABASE_ID, PROJECTS_ID, updates.projectId)
          .catch(() => null);
        if (!targetProject || targetProject.workspaceId !== existingTask.workspaceId) {
          return c.json({ error: "Target project does not belong to this workspace" }, 400);
        }
        payload.projectId = updates.projectId;
      }
      if (updates.dueDate !== undefined) {
        if (updates.dueDate) {
          payload.dueDate = typeof updates.dueDate === "string"
            ? updates.dueDate
            : updates.dueDate.toISOString();
        } else {
          payload.dueDate = existingTask.dueDate;
        }
      }
      if (updates.assigneeId !== undefined) {
        if (updates.assigneeId && updates.assigneeId !== "UNASSIGNED") {
          const validMember = await verifyWorkspaceMemberId(
            databases,
            existingTask.workspaceId,
            updates.assigneeId
          );
          if (!validMember) {
            return c.json({ error: "Invalid assignee: must be a member ID in this workspace" }, 400);
          }
          payload.assigneeId = validMember.$id || validMember.id;
        } else {
          payload.assigneeId = updates.assigneeId;
        }
      }
      if (updates.type !== undefined) payload.type = updates.type;
      if (updates.priority !== undefined) payload.priority = updates.priority;
      if (updates.parentId !== undefined) {
        if (updates.parentId) {
          if (updates.parentId === taskId) {
            return c.json({ error: "Task cannot be its own parent" }, 400);
          }
          const parentTask = await databases
            .getDocument<Task>(DATABASE_ID, TASKS_ID, updates.parentId)
            .catch(() => null);
          if (!parentTask || parentTask.workspaceId !== existingTask.workspaceId) {
            return c.json({ error: "Parent task does not belong to this workspace" }, 400);
          }
        }
        payload.parentId = updates.parentId;
      }
      // Do not trust client-supplied reporterId to alter task ownership
      if (updates.storyPoints !== undefined) payload.storyPoints = updates.storyPoints;
      if (updates.estimatedHours !== undefined) payload.estimatedHours = updates.estimatedHours;
      if (updates.sprintId !== undefined) {
        if (updates.sprintId) {
          const sprintDoc = await databases
            .getDocument<{ workspaceId: string }>(DATABASE_ID, SPRINTS_ID, updates.sprintId)
            .catch(() => null);
          if (!sprintDoc || sprintDoc.workspaceId !== existingTask.workspaceId) {
            return c.json({ error: "Sprint does not belong to this workspace" }, 400);
          }
        }
        payload.sprintId = updates.sprintId;
      }

      const task = await databases.updateDocument<Task>(
        DATABASE_ID,
        TASKS_ID,
        taskId,
        payload
      );

      // Record status change activity if changed
      if (updates.status && updates.status !== existingTask.status) {
        try {
          await databases.createDocument(
            DATABASE_ID,
            TASK_ACTIVITY_ID,
            ID.unique(),
            {
              taskId,
              memberId: profile.id,
              action: "STATUS_CHANGED",
              field: "status",
              oldValue: existingTask.status,
              newValue: (payload.status as string) || updates.status,
            }
          );
        } catch {
          // ignore activity error
        }
      }

      return c.json({ data: task });
    }
  )
  .get("/:taskId", withWorkspaceAuth({ resource: "task" }), async (c) => {
    const databases = c.get("databases");
    const profile = c.get("permissionProfile");
    const task = c.get("resolvedResource") as Task;

    if (
      !can(profile, "tasks:view.all", {
        projectId: task.projectId,
        resource: { assigneeId: task.assigneeId, reporterId: task.reporterId },
      })
    ) {
      return deny(c, "tasks:view.all");
    }

    const [project, member] = await Promise.all([
      databases
        .getDocument<Project>(DATABASE_ID, PROJECTS_ID, task.projectId)
        .catch(() => null),
      task.assigneeId
        ? databases
            .getDocument<Member>(DATABASE_ID, MEMBERS_ID, task.assigneeId)
            .catch(() => null)
        : Promise.resolve(null),
    ]);

    if (!project) {
      return c.json({ error: "Project not found" }, 404);
    }

    let assignee: Member & { name: string; email: string };
    if (member) {
      const [hydrated] = await hydrateWorkspaceMembers([member]);
      assignee = hydrated;
    } else {
      assignee = {
        $id: task.assigneeId || "",
        id: task.assigneeId || "",
        created_at: task.created_at,
        updated_at: task.updated_at,
        $createdAt: task.$createdAt,
        $updatedAt: task.$updatedAt,
        workspaceId: task.workspaceId,
        userId: "",
        role: "MEMBER" as Member["role"],
        name: "Unassigned",
        email: "",
      };
    }

    return c.json({
      data: {
        ...task,
        project,
        assignee,
      },
    });
  })
  .post(
    "/bulk-update",
    zValidator(
      "json",
      z.object({
        tasks: z.array(
          z.object({
            $id: z.string().optional(),
            id: z.string().optional(),
            status: z.nativeEnum(TaskStatus),
            position: z.number().int().positive().min(1000).max(1_000_000),
          })
        ),
      })
    ),
    withWorkspaceAuth({
      includeCollegePersona: false,
      resolveWorkspaceId: async (c) => {
        const body = await c.req.raw.clone().json().catch(() => null);
        const firstId = body?.tasks?.[0]?.$id || body?.tasks?.[0]?.id;
        if (!firstId || typeof firstId !== "string") return undefined;
        const adminDb = getAdminDatabases("tasks:bulk-update-ws");
        const firstTask = await adminDb
          .getDocument<Task>(DATABASE_ID, TASKS_ID, firstId)
          .catch(() => null);
        return firstTask?.workspaceId;
      },
    }),
    async (c) => {
      const databases = c.get("databases");
      const workspace = c.get("workspace");
      const workspaceId = c.get("workspaceId");
      const profile = c.get("permissionProfile");
      const { tasks } = c.req.valid("json");

      const taskIds = tasks.map((t) => t.$id || t.id || "").filter(Boolean);
      if (taskIds.length === 0) {
        return c.json({ error: "No tasks provided" }, 400);
      }

      const tasksToUpdate = await databases.listDocuments<Task>(
        DATABASE_ID,
        TASKS_ID,
        [Query.contains("$id", taskIds)]
      );

      if (tasksToUpdate.documents.length !== taskIds.length) {
        return c.json({ error: "One or more tasks were not found" }, 404);
      }

      const hasForeignTask = tasksToUpdate.documents.some(
        (doc) => doc.workspaceId !== workspaceId
      );
      if (hasForeignTask) {
        return c.json({ error: "All tasks must belong to the same workspace" }, 400);
      }

      const taskMap = new Map(
        tasksToUpdate.documents.map((doc) => [doc.$id || doc.id, doc])
      );

      if (!can(profile, "tasks:bulk_edit") && !can(profile, "tasks:transition")) {
        return deny(c, "tasks:transition");
      }

      for (const existing of tasksToUpdate.documents) {
        const canMove =
          can(profile, "tasks:transition", {
            projectId: existing.projectId,
            resource: { reporterId: existing.reporterId, assigneeId: existing.assigneeId },
          }) ||
          can(profile, "tasks:edit.any", {
            projectId: existing.projectId,
            resource: { reporterId: existing.reporterId, assigneeId: existing.assigneeId },
          });
        if (!canMove) {
          return deny(c, "tasks:transition");
        }
      }

      const updatedTasks = await Promise.all(
        tasks.map(async (task) => {
          const taskId = task.$id || task.id;
          if (!taskId) return null;
          const existing = taskMap.get(taskId);
          if (!existing) return null;

          const gate = await enforceCollegeTaskGate({
            databases,
            workspace,
            profile,
            projectId: existing.projectId,
            requestedStatus: task.status,
          });

          return databases.updateDocument<Task>(
            DATABASE_ID,
            TASKS_ID,
            taskId,
            { position: task.position, ...gate.gateFields }
          );
        })
      );

      return c.json({ data: updatedTasks.filter(Boolean) });
    }
  )
  // Comments endpoints
  .get("/:taskId/comments", withWorkspaceAuth({ resource: "task" }), async (c) => {
    const databases = c.get("databases");
    const profile = c.get("permissionProfile");
    const task = c.get("resolvedResource") as Task;
    const { taskId } = c.req.param();

    if (
      !can(profile, "tasks:view.all", {
        projectId: task.projectId,
        resource: { assigneeId: task.assigneeId, reporterId: task.reporterId },
      })
    ) {
      return deny(c, "tasks:view.all");
    }

    const comments = await databases.listDocuments<Comment>(
      DATABASE_ID,
      COMMENTS_ID,
      [Query.equal("taskId", taskId), Query.orderAsc("created_at")]
    );

    const authorIds = Array.from(new Set(comments.documents.map((c) => c.authorId).filter(Boolean)));
    const members = await databases.listDocuments<Member>(
      DATABASE_ID,
      MEMBERS_ID,
      authorIds.length > 0 ? [Query.contains("id", authorIds)] : []
    );

    const hydratedMembers = await hydrateWorkspaceMembers(members.documents);
    const memberById = new Map(hydratedMembers.map((m) => [m.$id || m.id, m]));
    const populatedComments = comments.documents.map((comment) => ({
      ...comment,
      author: memberById.get(comment.authorId),
    }));

    return c.json({ data: { documents: populatedComments, total: populatedComments.length } });
  })
  .post(
    "/:taskId/comments",
    zValidator("json", createCommentSchema),
    withWorkspaceAuth({ resource: "task" }),
    async (c) => {
      const databases = c.get("databases");
      const workspace = c.get("workspace");
      const profile = c.get("permissionProfile");
      const collegePersona = c.get("collegePersona");
      const task = c.get("resolvedResource") as Task;
      const { taskId } = c.req.param();
      const { content } = c.req.valid("json");

      let isAllowedToComment =
        can(profile, "comments:create", { projectId: task.projectId }) ||
        can(profile, "tasks:comments.create", { projectId: task.projectId });

      if (!isAllowedToComment && workspace.type === "COLLEGE") {
        if (collegePersona?.isHod || profile.role.level <= 1) {
          isAllowedToComment = true;
        } else {
          const adminDatabases = getAdminDatabases("tasks:comment-create");
          const teamDoc = await adminDatabases
            .listDocuments<{ id: string }>(DATABASE_ID, ACADEMIC_TEAMS_ID, [
              Query.equal("project_id", task.projectId),
              Query.limit(1),
            ])
            .catch(() => ({ documents: [] }));

          if (teamDoc.documents.length > 0) {
            const team = teamDoc.documents[0];
            const [guideMatch, studentMatch] = await Promise.all([
              adminDatabases
                .listDocuments<{ id: string }>(DATABASE_ID, TEAM_GUIDES_ID, [
                  Query.equal("team_id", team.id),
                  Query.equal("guide_member_id", profile.id),
                ])
                .catch(() => ({ documents: [] })),
              adminDatabases
                .listDocuments<{ id: string }>(DATABASE_ID, ACADEMIC_TEAM_MEMBERS_ID, [
                  Query.equal("team_id", team.id),
                  Query.equal("member_id", profile.id),
                ])
                .catch(() => ({ documents: [] })),
            ]);

            if (guideMatch.documents.length > 0 || studentMatch.documents.length > 0) {
              isAllowedToComment = true;
            }
          }
        }
      }

      if (!isAllowedToComment) {
        return deny(c, "comments:create");
      }

      const sanitizedContent = sanitizeHtml(content);

      const comment = await databases.createDocument<Comment>(
        DATABASE_ID,
        COMMENTS_ID,
        ID.unique(),
        {
          taskId,
          authorId: profile.id,
          content: sanitizedContent,
        }
      );

      // Record activity
      try {
        await databases.createDocument(
          DATABASE_ID,
          TASK_ACTIVITY_ID,
          ID.unique(),
          {
            taskId,
            memberId: profile.id,
            action: "COMMENT_ADDED",
            field: "comment",
            oldValue: null,
            newValue: sanitizedContent.slice(0, 50),
          }
        );
      } catch {
        // ignore activity error
      }

      return c.json({ data: comment });
    }
  )
  .delete("/:taskId/comments/:commentId", withWorkspaceAuth({ resource: "task" }), async (c) => {
    const databases = c.get("databases");
    const profile = c.get("permissionProfile");
    const task = c.get("resolvedResource") as Task;
    const { taskId, commentId } = c.req.param();

    const comment = await databases
      .getDocument<Comment>(DATABASE_ID, COMMENTS_ID, commentId)
      .catch(() => null);

    if (!comment || comment.taskId !== taskId) {
      return c.json({ error: "Comment not found" }, 404);
    }

    const canDeleteComment = can(profile, "comments:delete.any", {
      projectId: task.projectId,
      resource: { authorId: comment.authorId },
    });

    if (!canDeleteComment) {
      return deny(c, "comments:delete.any");
    }

    await databases.deleteDocument(DATABASE_ID, COMMENTS_ID, commentId);

    return c.json({ data: { $id: commentId, id: commentId } });
  })
  // Activity log endpoint
  .get("/:taskId/activity", withWorkspaceAuth({ resource: "task" }), async (c) => {
    const databases = c.get("databases");
    const profile = c.get("permissionProfile");
    const task = c.get("resolvedResource") as Task;
    const { taskId } = c.req.param();

    if (
      !can(profile, "tasks:view.all", {
        projectId: task.projectId,
        resource: { assigneeId: task.assigneeId, reporterId: task.reporterId },
      })
    ) {
      return deny(c, "tasks:view.all");
    }

    const activity = await databases.listDocuments<TaskActivity>(
      DATABASE_ID,
      TASK_ACTIVITY_ID,
      [Query.equal("taskId", taskId), Query.orderDesc("created_at")]
    );

    const memberIds = Array.from(new Set(activity.documents.map((a) => a.memberId).filter(Boolean)));
    const members = await databases.listDocuments<Member>(
      DATABASE_ID,
      MEMBERS_ID,
      memberIds.length > 0 ? [Query.contains("id", memberIds)] : []
    );

    const hydratedMembers = await hydrateWorkspaceMembers(members.documents);
    const memberById = new Map(hydratedMembers.map((m) => [m.$id || m.id, m]));
    const populatedActivity = activity.documents.map((act) => ({
      ...act,
      member: memberById.get(act.memberId),
    }));

    return c.json({ data: { documents: populatedActivity, total: populatedActivity.length } });
  })
  // Task Links endpoints
  .get("/:taskId/links", withWorkspaceAuth({ resource: "task" }), async (c) => {
    const databases = c.get("databases");
    const profile = c.get("permissionProfile");
    const task = c.get("resolvedResource") as Task;
    const { taskId } = c.req.param();

    if (
      !can(profile, "tasks:view.all", {
        projectId: task.projectId,
        resource: { assigneeId: task.assigneeId, reporterId: task.reporterId },
      })
    ) {
      return deny(c, "tasks:view.all");
    }

    const links = await databases.listDocuments<TaskLink>(
      DATABASE_ID,
      TASK_LINKS_ID,
      [Query.equal("sourceTaskId", taskId)]
    );

    const targetIds = links.documents.map((l) => l.targetTaskId);
    const targetTasks = await databases.listDocuments<Task>(
      DATABASE_ID,
      TASKS_ID,
      targetIds.length > 0 ? [Query.contains("$id", targetIds)] : []
    );

    const populatedLinks = links.documents.map((link) => ({
      ...link,
      targetTask: targetTasks.documents.find(
        (t) => t.$id === link.targetTaskId || t.id === link.targetTaskId
      ),
    }));

    return c.json({ data: { documents: populatedLinks, total: populatedLinks.length } });
  })
  .post(
    "/:taskId/links",
    zValidator("json", createTaskLinkSchema),
    withWorkspaceAuth({ resource: "task" }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const task = c.get("resolvedResource") as Task;
      const { taskId } = c.req.param();
      const { targetTaskId, linkType } = c.req.valid("json");

      if (!can(profile, "tasks:edit.any", { projectId: task.projectId })) {
        return deny(c, "tasks:edit.any");
      }

      const targetTask = await databases
        .getDocument<Task>(DATABASE_ID, TASKS_ID, targetTaskId)
        .catch(() => null);
      if (!targetTask || targetTask.workspaceId !== task.workspaceId) {
        return c.json({ error: "Target task must belong to this workspace" }, 400);
      }

      const link = await databases.createDocument<TaskLink>(
        DATABASE_ID,
        TASK_LINKS_ID,
        ID.unique(),
        {
          sourceTaskId: taskId,
          targetTaskId,
          linkType,
        }
      );

      return c.json({ data: link });
    }
  )
  .delete("/:taskId/links/:linkId", withWorkspaceAuth({ resource: "task" }), async (c) => {
    const databases = c.get("databases");
    const profile = c.get("permissionProfile");
    const task = c.get("resolvedResource") as Task;
    const { taskId, linkId } = c.req.param();

    if (!can(profile, "tasks:edit.any", { projectId: task.projectId })) {
      return deny(c, "tasks:edit.any");
    }

    const existingLink = await databases
      .getDocument<TaskLink>(DATABASE_ID, TASK_LINKS_ID, linkId)
      .catch(() => null);
    if (
      !existingLink ||
      (existingLink.sourceTaskId !== taskId && existingLink.targetTaskId !== taskId)
    ) {
      return c.json({ error: "Task link not found" }, 404);
    }

    await databases.deleteDocument(DATABASE_ID, TASK_LINKS_ID, linkId);

    return c.json({ data: { $id: linkId, id: linkId } });
  })
  // Labels endpoints
  .get(
    "/workspace-labels",
    zValidator("query", z.object({ workspaceId: z.string() })),
    withWorkspaceAuth(),
    async (c) => {
      const databases = c.get("databases");
      const { workspaceId } = c.req.valid("query");

      const labels = await databases.listDocuments<Label>(
        DATABASE_ID,
        LABELS_ID,
        [Query.equal("workspaceId", workspaceId)]
      );

      return c.json({ data: labels });
    }
  )
  .post(
    "/workspace-labels",
    zValidator("json", createLabelSchema),
    withWorkspaceAuth(),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const { workspaceId, name, color } = c.req.valid("json");

      if (!can(profile, "tasks:edit.any", { resource: { reporterId: "__workspace__" } })) {
        return deny(c, "tasks:edit.any");
      }

      const label = await databases.createDocument<Label>(
        DATABASE_ID,
        LABELS_ID,
        ID.unique(),
        {
          workspaceId,
          name,
          color,
        }
      );

      return c.json({ data: label });
    }
  );

export default app;
