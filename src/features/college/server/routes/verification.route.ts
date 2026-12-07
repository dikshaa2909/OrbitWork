import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";

import {
  ACADEMIC_TEAMS_ID,
  DATABASE_ID,
  MILESTONES_ID,
  SUBMISSIONS_ID,
  TASKS_ID,
} from "@/config";
import {
  submitTaskWorkSchema,
  verifyTaskSchema,
  type AcademicTeam,
  type GuideSubmissionItem,
  type Milestone,
  type Submission,
} from "@/features/college/types";
import { TaskStatus, type Task } from "@/features/tasks/types";
import { deny, withWorkspaceAuth } from "@/lib/auth-middleware";
import { sanitizeHtml } from "@/lib/sanitize";
import { Query, getAdminDatabases } from "@/lib/supabase";
import {
  assertAssignedGuide,
  assertTeamMemberOrGuide,
  isHodActor,
} from "../services/auth-guards";
import {
  aggregateSubmissionEvaluations,
  fetchMilestoneRubricsAndCriteria,
} from "../services/milestone-evaluation.service";
import {
  fetchGuideVerificationQueueItems,
  fetchWorkspaceBatchTeamIds,
} from "../services/team-progress.service";
import { resolveWorkspaceUserDirectory } from "../services/user-enrichment.service";

async function listGuideSubmissions(params: {
  workspaceId: string;
  batchId?: string;
  memberId: string;
  userId: string;
  isHod: boolean;
}): Promise<GuideSubmissionItem[]> {
  const { workspaceId, batchId, memberId, userId, isHod } = params;
  const adminDatabases = getAdminDatabases("college:guide-submissions");

  const { batchIds, teams } = await fetchWorkspaceBatchTeamIds(
    adminDatabases,
    workspaceId,
    { batchId, memberId, userId, isHod }
  );

  if (batchIds.length === 0 || teams.length === 0) {
    return [];
  }

  const targetTeamIds = teams.map((t) => t.id);
  const teamMap = new Map<string, AcademicTeam>();
  for (const t of teams) teamMap.set(t.id, t);

  const [milestonesDoc, submissionsDoc] = await Promise.all([
    adminDatabases.listDocuments<Milestone>(DATABASE_ID, MILESTONES_ID, [
      Query.contains("batch_id", batchIds),
      Query.orderAsc("order_index"),
    ]),
    adminDatabases.listDocuments<Submission>(DATABASE_ID, SUBMISSIONS_ID, [
      Query.contains("team_id", targetTeamIds),
      Query.orderDesc("submitted_at"),
    ]),
  ]);

  const milestoneMap = new Map<string, Milestone>();
  for (const m of milestonesDoc.documents) milestoneMap.set(m.id, m);

  const milestoneIds = milestonesDoc.documents.map((m) => m.id);
  const subIds = submissionsDoc.documents.map((s) => s.id);
  const submitterIds = Array.from(
    new Set(submissionsDoc.documents.map((s) => s.submitted_by).filter(Boolean))
  );

  const [{ criteriaByMilestone }, evalBySub, userDir] = await Promise.all([
    fetchMilestoneRubricsAndCriteria(adminDatabases, milestoneIds),
    aggregateSubmissionEvaluations(adminDatabases, subIds),
    resolveWorkspaceUserDirectory(adminDatabases, workspaceId, submitterIds),
  ]);

  return submissionsDoc.documents.map((sub) => {
    const team = teamMap.get(sub.team_id);
    const milestone = milestoneMap.get(sub.milestone_id);
    const evalSummary = evalBySub.get(sub.id);

    return {
      submission_id: sub.id,
      milestone_id: sub.milestone_id,
      milestone_title: milestone?.title || "Milestone Review",
      milestone_description: milestone?.description || null,
      due_date: milestone?.due_date || null,
      max_marks: Number(milestone?.max_marks) || 100,
      team_id: sub.team_id,
      team_code: team?.team_code || "GRP",
      team_title: team?.title || "Academic Project",
      status: sub.status as GuideSubmissionItem["status"],
      notes: sub.notes || null,
      file_url: sub.file_url || null,
      version: sub.version || 1,
      submitted_at: sub.submitted_at,
      submitted_by_name: userDir.get(sub.submitted_by)?.name || "Student Lead",
      rubric_criteria: criteriaByMilestone.get(sub.milestone_id) || [],
      evaluations: evalSummary?.entries || [],
      total_score: evalSummary ? evalSummary.totalScore : null,
      remarks: evalSummary?.remarks || null,
    };
  });
}

const app = new Hono()
  .get(
    "/batches/:batchId/guide-submissions",
    withWorkspaceAuth({ resource: "batch" }),
    async (c) => {
      const user = c.get("user");
      const { batchId } = c.req.param();
      const workspaceId = c.get("workspaceId");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");

      const items = await listGuideSubmissions({
        workspaceId,
        batchId,
        memberId: member.id,
        userId: user.$id,
        isHod: isHodActor(profile, permissions, collegePersona),
      });

      return c.json({ data: items });
    }
  )

  .get(
    "/workspaces/:workspaceId/guide-submissions",
    withWorkspaceAuth(),
    zValidator(
      "query",
      z.object({
        batchId: z.string().optional(),
      })
    ),
    async (c) => {
      const user = c.get("user");
      const workspaceId = c.get("workspaceId");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");
      const { batchId } = c.req.valid("query");

      const items = await listGuideSubmissions({
        workspaceId,
        batchId,
        memberId: member.id,
        userId: user.$id,
        isHod: isHodActor(profile, permissions, collegePersona),
      });

      return c.json({ data: items });
    }
  )

  .get(
    "/guide/pending-tasks",
    zValidator(
      "query",
      z.object({
        workspaceId: z.string().trim().min(1),
        batchId: z.string().optional(),
      })
    ),
    withWorkspaceAuth(),
    async (c) => {
      const user = c.get("user");
      const workspaceId = c.get("workspaceId");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");
      const { batchId } = c.req.valid("query");

      const adminDatabases = getAdminDatabases("college:get-pending-tasks");
      const items = await fetchGuideVerificationQueueItems({
        databases: adminDatabases,
        workspaceId,
        batchId,
        userId: user.$id,
        memberId: member.id,
        isHod: isHodActor(profile, permissions, collegePersona),
      });

      return c.json({ data: items });
    }
  )

  .get(
    "/guide/verification-queue",
    zValidator(
      "query",
      z.object({
        workspaceId: z.string().trim().min(1),
        batchId: z.string().optional(),
      })
    ),
    withWorkspaceAuth(),
    async (c) => {
      const user = c.get("user");
      const workspaceId = c.get("workspaceId");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");
      const { batchId } = c.req.valid("query");

      const adminDatabases = getAdminDatabases("college:get-verification-queue");
      const items = await fetchGuideVerificationQueueItems({
        databases: adminDatabases,
        workspaceId,
        batchId,
        userId: user.$id,
        memberId: member.id,
        isHod: isHodActor(profile, permissions, collegePersona),
      });

      return c.json({ data: items });
    }
  )

  .post(
    "/tasks/:taskId/submit-work",
    withWorkspaceAuth({ resource: "task" }),
    zValidator("json", submitTaskWorkSchema),
    async (c) => {
      const user = c.get("user");
      const { taskId } = c.req.param();
      const { submissionNotes, submissionFileUrl } = c.req.valid("json");
      const task = c.get("resolvedResource") as Task;
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");

      const adminDatabases = getAdminDatabases("college:submit-task-work");
      const isHod = isHodActor(profile, permissions, collegePersona);

      // Restrict to assigned student or a verified member/guide of the task's academic team
      const isAssignee = task.assigneeId === member.id;
      if (!isAssignee && !isHod) {
        const teamDoc = await adminDatabases.listDocuments<AcademicTeam>(
          DATABASE_ID,
          ACADEMIC_TEAMS_ID,
          [Query.equal("project_id", task.projectId), Query.limit(1)]
        );
        if (teamDoc.documents.length > 0) {
          await assertTeamMemberOrGuide(
            adminDatabases,
            teamDoc.documents[0].id,
            member.id,
            false,
            user.$id
          );
        } else if (
          !permissions.can("tasks:transition", {
            projectId: task.projectId,
            resource: { reporterId: task.reporterId, assigneeId: task.assigneeId },
          })
        ) {
          return deny(c, "tasks:transition");
        }
      }

      const now = new Date().toISOString();
      const updated = await adminDatabases.updateDocument<Task>(
        DATABASE_ID,
        TASKS_ID,
        taskId,
        {
          status: TaskStatus.IN_REVIEW,
          verification_status: "PENDING_GUIDE_REVIEW",
          review_status: "READY_FOR_REVIEW",
          submission_notes: sanitizeHtml(submissionNotes),
          submission_file_url: submissionFileUrl || null,
          submitted_for_review_at: now,
          updated_at: now,
        }
      );

      return c.json({ data: updated });
    }
  )

  .post(
    "/tasks/:taskId/verify",
    withWorkspaceAuth({ resource: "task" }),
    zValidator("json", verifyTaskSchema),
    async (c) => {
      const user = c.get("user");
      const { taskId } = c.req.param();
      const { decision, feedback } = c.req.valid("json");
      const task = c.get("resolvedResource") as Task;
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");

      const adminDatabases = getAdminDatabases("college:verify-task");

      const isHodOrVerifier =
        isHodActor(profile, permissions, collegePersona) ||
        permissions.can("college:tasks.verify") ||
        permissions.can("tasks:verify");

      const teamDoc = await adminDatabases.listDocuments<AcademicTeam>(
        DATABASE_ID,
        ACADEMIC_TEAMS_ID,
        [Query.equal("project_id", task.projectId), Query.limit(1)]
      );

      if (teamDoc.documents.length > 0) {
        await assertAssignedGuide(
          adminDatabases,
          teamDoc.documents[0].id,
          member.id,
          isHodOrVerifier,
          user.$id
        );
      } else if (!isHodOrVerifier) {
        return deny(c, "college:tasks.verify");
      }

      const now = new Date().toISOString();
      const isApproved = decision === "APPROVED" || decision === "APPROVE";
      const sanitizedFeedback = feedback ? sanitizeHtml(feedback) : null;

      const updates: Record<string, unknown> = {
        updated_at: now,
        guide_feedback: sanitizedFeedback,
        reviewer_feedback: sanitizedFeedback,
        reviewed_at: now,
        reviewed_by: member.id,
      };

      if (isApproved) {
        updates.status = TaskStatus.DONE;
        updates.verification_status = "APPROVED";
        updates.review_status = "APPROVED";
        updates.verified_at = now;
        updates.verified_by = member.id;
      } else {
        updates.status = TaskStatus.IN_PROGRESS;
        updates.verification_status = "CHANGES_REQUESTED";
        updates.review_status = "CHANGES_REQUESTED";
      }

      const updated = await adminDatabases.updateDocument<Task>(
        DATABASE_ID,
        TASKS_ID,
        taskId,
        updates
      );

      return c.json({ data: updated });
    }
  );

export default app;
