import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";

import {
  ACADEMIC_TEAM_MEMBERS_ID,
  ACADEMIC_TEAMS_ID,
  BATCHES_ID,
  DATABASE_ID,
  MILESTONES_ID,
  SUBMISSIONS_ID,
  TASKS_ID,
  TEAM_GUIDES_ID,
} from "@/config";
import {
  createBatchSchema,
  type AcademicTeam,
  type AcademicTeamMember,
  type Batch,
  type BatchGroupProgress,
  type Milestone,
  type Submission,
  type TeamGuide,
} from "@/features/college/types";
import type { Task } from "@/features/tasks/types";
import { deny, withWorkspaceAuth } from "@/lib/auth-middleware";
import { ID, Query, getAdminDatabases, getSupabaseAdminClient } from "@/lib/supabase";
import { isHodActor } from "../services/auth-guards";
import { aggregateSubmissionEvaluations } from "../services/milestone-evaluation.service";
import { computeTeamTaskMetrics } from "../services/team-progress.service";
import { resolveWorkspaceUserDirectory } from "../services/user-enrichment.service";

const app = new Hono()
  .get("/workspaces/:workspaceId/batches", withWorkspaceAuth(), async (c) => {
    const workspaceId = c.get("workspaceId");
    const adminDatabases = getAdminDatabases("college:list-batches");

    try {
      const batchesDoc = await adminDatabases.listDocuments<Batch>(
        DATABASE_ID,
        BATCHES_ID,
        [Query.equal("workspace_id", workspaceId), Query.orderDesc("created_at")]
      );

      const batchIds = batchesDoc.documents.map((b) => b.id);
      const teamCounts = new Map<string, number>();
      const milestoneCounts = new Map<string, number>();

      if (batchIds.length > 0) {
        const [allTeams, allMilestones] = await Promise.all([
          adminDatabases.listDocuments<{ batch_id: string }>(
            DATABASE_ID,
            ACADEMIC_TEAMS_ID,
            [Query.contains("batch_id", batchIds)]
          ),
          adminDatabases.listDocuments<{ batch_id: string }>(
            DATABASE_ID,
            MILESTONES_ID,
            [Query.contains("batch_id", batchIds)]
          ),
        ]);

        for (const t of allTeams.documents) {
          teamCounts.set(t.batch_id, (teamCounts.get(t.batch_id) || 0) + 1);
        }
        for (const m of allMilestones.documents) {
          milestoneCounts.set(m.batch_id, (milestoneCounts.get(m.batch_id) || 0) + 1);
        }
      }

      const enrichedBatches = batchesDoc.documents.map((batch) => ({
        ...batch,
        teams_count: teamCounts.get(batch.id) || 0,
        milestones_count: milestoneCounts.get(batch.id) || 0,
      }));

      return c.json({ data: enrichedBatches });
    } catch (err: unknown) {
      console.error("Error listing batches:", err);
      return c.json({ data: [] });
    }
  })

  .post(
    "/workspaces/:workspaceId/batches",
    withWorkspaceAuth({ permission: "college:batches.manage" }),
    zValidator("json", createBatchSchema),
    async (c) => {
      const workspaceId = c.get("workspaceId");
      const { name, department, academicYear } = c.req.valid("json");

      const adminDatabases = getAdminDatabases("college:create-batch");

      const batchId = ID.unique();
      const newBatch = await adminDatabases.createDocument<Batch>(
        DATABASE_ID,
        BATCHES_ID,
        batchId,
        {
          id: batchId,
          workspace_id: workspaceId,
          name,
          department,
          academic_year: academicYear,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
      );

      return c.json({ data: newBatch });
    }
  )

  .get(
    "/batches/:batchId/export-sheet",
    withWorkspaceAuth({ resource: "batch", permission: "college:reports.export" }),
    async (c) => {
      const { batchId } = c.req.param();
      const batch = c.get("resolvedResource") as Batch;
      const adminDatabases = getAdminDatabases("college:export-sheet");

      const [teamsDoc, milestonesDoc] = await Promise.all([
        adminDatabases.listDocuments<AcademicTeam>(DATABASE_ID, ACADEMIC_TEAMS_ID, [
          Query.equal("batch_id", batchId),
          Query.orderAsc("team_code"),
        ]),
        adminDatabases.listDocuments<Milestone>(DATABASE_ID, MILESTONES_ID, [
          Query.equal("batch_id", batchId),
          Query.orderAsc("order_index"),
        ]),
      ]);

      const teamIds = teamsDoc.documents.map((t) => t.id);
      const milestoneIds = milestonesDoc.documents.map((m) => m.id);

      const [membersDoc, guidesDoc, submissionsDoc] = await Promise.all([
        teamIds.length > 0
          ? adminDatabases.listDocuments<AcademicTeamMember>(
              DATABASE_ID,
              ACADEMIC_TEAM_MEMBERS_ID,
              [Query.contains("team_id", teamIds)]
            )
          : { documents: [] as AcademicTeamMember[] },
        teamIds.length > 0
          ? adminDatabases.listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
              Query.contains("team_id", teamIds),
            ])
          : { documents: [] as TeamGuide[] },
        teamIds.length > 0 && milestoneIds.length > 0
          ? adminDatabases.listDocuments<Submission>(DATABASE_ID, SUBMISSIONS_ID, [
              Query.contains("team_id", teamIds),
              Query.contains("milestone_id", milestoneIds),
              Query.orderDesc("version"),
            ])
          : { documents: [] as Submission[] },
      ]);

      const memberCountByTeam = new Map<string, number>();
      for (const m of membersDoc.documents) {
        memberCountByTeam.set(m.team_id, (memberCountByTeam.get(m.team_id) || 0) + 1);
      }

      const guideCountByTeam = new Map<string, number>();
      for (const g of guidesDoc.documents) {
        guideCountByTeam.set(g.team_id, (guideCountByTeam.get(g.team_id) || 0) + 1);
      }

      const latestSubByKey = new Map<string, Submission>();
      for (const s of submissionsDoc.documents) {
        const key = `${s.team_id}_${s.milestone_id}`;
        if (!latestSubByKey.has(key)) {
          latestSubByKey.set(key, s);
        }
      }

      const subIds = Array.from(latestSubByKey.values()).map((s) => s.id);
      const evalBySub = await aggregateSubmissionEvaluations(adminDatabases, subIds);

      const reportRows = teamsDoc.documents.map((t) => {
        let totalScore = 0;
        const milestoneScores: Record<string, number> = {};

        for (const m of milestonesDoc.documents) {
          const latestSub = latestSubByKey.get(`${t.id}_${m.id}`);
          const score = latestSub ? evalBySub.get(latestSub.id)?.totalScore ?? 0 : 0;
          milestoneScores[m.title] = score;
          totalScore += score;
        }

        return {
          teamCode: t.team_code,
          title: t.title,
          memberCount: memberCountByTeam.get(t.id) || 0,
          guideCount: guideCountByTeam.get(t.id) || 0,
          milestones: milestoneScores,
          totalMarks: totalScore,
        };
      });

      return c.json({
        data: {
          batchName: batch.name,
          department: batch.department,
          academicYear: batch.academic_year,
          milestoneHeaders: milestonesDoc.documents.map((m) => m.title),
          rows: reportRows,
        },
      });
    }
  )

  .get(
    "/batches/:batchId/overview",
    withWorkspaceAuth({ resource: "batch" }),
    async (c) => {
      const { batchId } = c.req.param();
      const batch = c.get("resolvedResource") as Batch;
      const adminDatabases = getAdminDatabases("college:get-batch-overview");

      try {
        const adminClient = getSupabaseAdminClient();
        const { data: rpcRows, error: rpcError } = await adminClient.rpc(
          "get_batch_groups_progress",
          { p_batch_id: batchId }
        );

        if (!rpcError && rpcRows && Array.isArray(rpcRows)) {
          return c.json({ data: rpcRows as BatchGroupProgress[] });
        }
      } catch {
        // Fallback to manual aggregation if RPC is unavailable
      }

      try {
        const teamsDoc = await adminDatabases.listDocuments<AcademicTeam>(
          DATABASE_ID,
          ACADEMIC_TEAMS_ID,
          [Query.equal("batch_id", batchId), Query.orderAsc("team_code")]
        );

        const teamIds = teamsDoc.documents.map((t) => t.id);
        const projectIds = teamsDoc.documents.map((t) => t.project_id).filter(Boolean) as string[];

        const [guidesDoc, userDir, tasksDoc] = await Promise.all([
          teamIds.length > 0
            ? adminDatabases.listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
                Query.contains("team_id", teamIds),
              ])
            : { documents: [] as TeamGuide[] },
          resolveWorkspaceUserDirectory(adminDatabases, batch.workspace_id),
          projectIds.length > 0
            ? adminDatabases.listDocuments<Task>(DATABASE_ID, TASKS_ID, [
                Query.contains("projectId", projectIds),
              ])
            : { documents: [] as Task[] },
        ]);

        const guideByTeam = new Map<string, { id: string; name: string }>();
        for (const g of guidesDoc.documents) {
          guideByTeam.set(g.team_id, {
            id: g.guide_member_id,
            name: userDir.get(g.guide_member_id)?.name || "Faculty Guide",
          });
        }

        const tasksByProject = new Map<string, Task[]>();
        for (const t of tasksDoc.documents) {
          const list = tasksByProject.get(t.projectId) || [];
          list.push(t);
          tasksByProject.set(t.projectId, list);
        }

        const overview: BatchGroupProgress[] = teamsDoc.documents.map((t) => {
          const teamTasks = t.project_id ? tasksByProject.get(t.project_id) || [] : [];
          const metrics = computeTeamTaskMetrics(teamTasks);
          const guideInfo = guideByTeam.get(t.id);

          return {
            team_id: t.id,
            team_code: t.team_code,
            project_title: t.title,
            project_id: t.project_id,
            lead_name: userDir.get(t.lead_member_id)?.name || "Lead",
            lead_member_id: t.lead_member_id,
            guide_name: guideInfo?.name || "Not Assigned",
            guide_id: guideInfo?.id || null,
            ...metrics,
            latest_activity_timestamp: t.updated_at || t.created_at,
          };
        });

        return c.json({ data: overview });
      } catch (err: unknown) {
        console.error("Error generating batch overview:", err);
        return c.json({ data: [] });
      }
    }
  )

  .get(
    "/batches/:batchId/hod-overview",
    withWorkspaceAuth({ resource: "batch" }),
    async (c) => {
      const { batchId } = c.req.param();
      const batch = c.get("resolvedResource") as Batch;
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");

      const canView =
        isHodActor(profile, permissions, collegePersona) ||
        permissions.can("reports:view");
      if (!canView) {
        return deny(c, "college:batches.manage");
      }

      const adminDatabases = getAdminDatabases("college:hod-overview");

      try {
        const teamsDoc = await adminDatabases.listDocuments<AcademicTeam>(
          DATABASE_ID,
          ACADEMIC_TEAMS_ID,
          [Query.equal("batch_id", batchId), Query.orderAsc("team_code")]
        );
        const teamIds = teamsDoc.documents.map((t) => t.id);

        if (teamIds.length === 0) {
          return c.json({ data: [] });
        }

        const projectIds = teamsDoc.documents
          .map((t) => t.project_id)
          .filter(Boolean) as string[];

        const [teamGuidesDoc, teamMembersDoc, userDir, tasksDoc] = await Promise.all([
          adminDatabases.listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
            Query.contains("team_id", teamIds),
          ]),
          adminDatabases.listDocuments<AcademicTeamMember>(
            DATABASE_ID,
            ACADEMIC_TEAM_MEMBERS_ID,
            [Query.contains("team_id", teamIds)]
          ),
          resolveWorkspaceUserDirectory(adminDatabases, batch.workspace_id),
          projectIds.length > 0
            ? adminDatabases
                .listDocuments<Task>(DATABASE_ID, TASKS_ID, [
                  Query.contains("projectId", projectIds),
                ])
                .catch(() => ({ documents: [] as Task[] }))
            : { documents: [] as Task[] },
        ]);

        const guideByTeam = new Map<string, { id: string; name: string }>();
        for (const g of teamGuidesDoc.documents) {
          guideByTeam.set(g.team_id, {
            id: g.guide_member_id,
            name: userDir.get(g.guide_member_id)?.name || "Faculty Guide",
          });
        }

        const studentCountByTeam = new Map<string, number>();
        for (const tm of teamMembersDoc.documents) {
          studentCountByTeam.set(
            tm.team_id,
            (studentCountByTeam.get(tm.team_id) || 0) + 1
          );
        }

        const tasksByProject = new Map<string, Task[]>();
        for (const t of tasksDoc.documents) {
          const list = tasksByProject.get(t.projectId) || [];
          list.push(t);
          tasksByProject.set(t.projectId, list);
        }

        const overview = teamsDoc.documents.map((t) => {
          const teamTasks = t.project_id ? tasksByProject.get(t.project_id) || [] : [];
          const metrics = computeTeamTaskMetrics(teamTasks);
          const guide = guideByTeam.get(t.id);
          const leadName = t.lead_member_id
            ? userDir.get(t.lead_member_id)?.name || "Assigned Lead"
            : "Unassigned";

          return {
            team_id: t.id,
            team_code: t.team_code,
            project_title: t.title,
            guide_id: guide?.id || null,
            guide_name: guide?.name || "Not Allocated",
            lead_name: leadName,
            student_count: studentCountByTeam.get(t.id) || 0,
            ...metrics,
            latest_activity_timestamp: t.updated_at || t.created_at,
          };
        });

        return c.json({ data: overview });
      } catch (err: unknown) {
        console.error("Error generating HOD overview:", err);
        return c.json({ data: [] });
      }
    }
  );

export default app;
