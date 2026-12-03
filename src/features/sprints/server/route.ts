import { z } from "zod";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";

import { DATABASE_ID, SPRINTS_ID } from "@/config";
import { ID, Query } from "@/lib/supabase";
import { withWorkspaceAuth } from "@/lib/auth-middleware";
import { Context } from "hono";
import { can } from "@/lib/permissions/engine";

import { createSprintSchema, updateSprintSchema } from "../schemas";
import { Sprint, SprintStatus } from "../types";

const deny = (c: Context, key: string) =>
  c.json({ error: `Forbidden: '${key}' permission required`, requiredPermission: key, canRequest: true }, 403);

const app = new Hono()
  .get(
    "/",
    zValidator(
      "query",
      z.object({
        workspaceId: z.string(),
        projectId: z.string().nullish(),
      })
    ),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const { workspaceId, projectId } = c.req.valid("query");

      const queries = [
        Query.equal("workspaceId", workspaceId),
        Query.orderDesc("created_at"),
      ];

      if (projectId) {
        queries.push(Query.equal("projectId", projectId));
      }

      const sprints = await databases.listDocuments<Sprint>(
        DATABASE_ID,
        SPRINTS_ID,
        queries
      );

      return c.json({ data: sprints });
    }
  )
  .get("/:sprintId", withWorkspaceAuth({ resource: "sprint", includeCollegePersona: false }), async (c) => {
    const sprint = c.get("resolvedResource") as Sprint;

    return c.json({ data: sprint });
  })
  .post(
    "/",
    zValidator("json", createSprintSchema),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const { workspaceId, projectId, name, goal, startDate, endDate } =
        c.req.valid("json");

      if (!can(profile, "sprints:manage", { projectId: projectId || undefined })) {
        return deny(c, "sprints:manage");
      }

      const sprint = await databases.createDocument<Sprint>(
        DATABASE_ID,
        SPRINTS_ID,
        ID.unique(),
        {
          workspaceId,
          projectId: projectId || null,
          name,
          goal: goal || null,
          startDate: startDate ? startDate.toISOString() : null,
          endDate: endDate ? endDate.toISOString() : null,
          status: SprintStatus.PLANNING,
        }
      );

      return c.json({ data: sprint });
    }
  )
  .patch(
    "/:sprintId",
    zValidator("json", updateSprintSchema),
    withWorkspaceAuth({ resource: "sprint", includeCollegePersona: false }),
    async (c) => {
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const sprint = c.get("resolvedResource") as Sprint;
      const { sprintId } = c.req.param();
      const updates = c.req.valid("json");

      if (!can(profile, "sprints:manage", { projectId: sprint.projectId || undefined })) {
        return deny(c, "sprints:manage");
      }

      const updatedSprint = await databases.updateDocument<Sprint>(
        DATABASE_ID,
        SPRINTS_ID,
        sprintId,
        {
          ...(updates.name && { name: updates.name }),
          ...(updates.goal !== undefined && { goal: updates.goal }),
          ...(updates.startDate && { startDate: updates.startDate.toISOString() }),
          ...(updates.endDate && { endDate: updates.endDate.toISOString() }),
          ...(updates.status && { status: updates.status }),
        }
      );

      return c.json({ data: updatedSprint });
    }
  )
  .delete("/:sprintId", withWorkspaceAuth({ resource: "sprint", includeCollegePersona: false }), async (c) => {
    const databases = c.get("databases");
    const profile = c.get("permissionProfile");
    const sprint = c.get("resolvedResource") as Sprint;
    const { sprintId } = c.req.param();

    if (!can(profile, "sprints:manage", { projectId: sprint.projectId || undefined })) {
      return deny(c, "sprints:manage");
    }

    await databases.deleteDocument(DATABASE_ID, SPRINTS_ID, sprintId);

    return c.json({ data: { $id: sprintId, id: sprintId } });
  })
  .post("/:sprintId/start", withWorkspaceAuth({ resource: "sprint", includeCollegePersona: false }), async (c) => {
    const databases = c.get("databases");
    const profile = c.get("permissionProfile");
    const sprint = c.get("resolvedResource") as Sprint;
    const { sprintId } = c.req.param();

    if (!can(profile, "sprints:manage", { projectId: sprint.projectId || undefined })) {
      return deny(c, "sprints:manage");
    }

    const updatedSprint = await databases.updateDocument<Sprint>(
      DATABASE_ID,
      SPRINTS_ID,
      sprintId,
      {
        status: SprintStatus.ACTIVE,
        startDate: sprint.startDate || new Date().toISOString(),
      }
    );

    return c.json({ data: updatedSprint });
  })
  .post("/:sprintId/complete", withWorkspaceAuth({ resource: "sprint", includeCollegePersona: false }), async (c) => {
    const databases = c.get("databases");
    const profile = c.get("permissionProfile");
    const sprint = c.get("resolvedResource") as Sprint;
    const { sprintId } = c.req.param();

    if (!can(profile, "sprints:manage", { projectId: sprint.projectId || undefined })) {
      return deny(c, "sprints:manage");
    }

    const updatedSprint = await databases.updateDocument<Sprint>(
      DATABASE_ID,
      SPRINTS_ID,
      sprintId,
      {
        status: SprintStatus.COMPLETED,
        endDate: new Date().toISOString(),
      }
    );

    return c.json({ data: updatedSprint });
  });

export default app;
