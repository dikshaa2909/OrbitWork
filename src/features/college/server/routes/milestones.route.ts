import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";

import {
  ACADEMIC_TEAM_MEMBERS_ID,
  ACADEMIC_TEAMS_ID,
  DATABASE_ID,
  MILESTONES_ID,
  RUBRIC_CRITERIA_ID,
  RUBRICS_ID,
  SUBMISSIONS_ID,
  TEAM_GUIDES_ID,
} from "@/config";
import {
  createMilestoneSchema,
  type AcademicTeam,
  type AcademicTeamMember,
  type Batch,
  type Milestone,
  type Rubric,
  type RubricCriteria,
  type Submission,
  type TeamGuide,
  type TeamMilestoneItem,
} from "@/features/college/types";
import { deny, withWorkspaceAuth } from "@/lib/auth-middleware";
import { sanitizeHtml } from "@/lib/sanitize";
import { ID, Query, getAdminDatabases } from "@/lib/supabase";
import { assertTeamMemberOrGuide, isHodActor } from "../services/auth-guards";
import {
  aggregateSubmissionEvaluations,
  deriveMilestoneEvaluationStatus,
  fetchMilestoneRubricsAndCriteria,
} from "../services/milestone-evaluation.service";
import { resolveWorkspaceUserDirectory } from "../services/user-enrichment.service";

const app = new Hono()
  .get(
    "/batches/:batchId/milestones",
    withWorkspaceAuth({ resource: "batch" }),
    async (c) => {
      const member = c.get("member");
      const { batchId } = c.req.param();
      const adminDatabases = getAdminDatabases("college:list-milestones");

      try {
        const [milestonesDoc, batchTeamsDoc, myTeams] = await Promise.all([
          adminDatabases.listDocuments<Milestone>(DATABASE_ID, MILESTONES_ID, [
            Query.equal("batch_id", batchId),
            Query.orderAsc("order_index"),
          ]),
          adminDatabases.listDocuments<AcademicTeam>(DATABASE_ID, ACADEMIC_TEAMS_ID, [
            Query.equal("batch_id", batchId),
          ]),
          adminDatabases.listDocuments<AcademicTeamMember>(
            DATABASE_ID,
            ACADEMIC_TEAM_MEMBERS_ID,
            [Query.equal("member_id", member.id)]
          ),
        ]);

        const batchTeamIds = new Set(batchTeamsDoc.documents.map((t) => t.id));
        const myTeamIdsInBatch = myTeams.documents
          .map((m) => m.team_id)
          .filter((id) => batchTeamIds.has(id));

        const milestoneIds = milestonesDoc.documents.map((m) => m.id);
        const [{ rubrics, criteria }, allBatchSubs] = await Promise.all([
          fetchMilestoneRubricsAndCriteria(adminDatabases, milestoneIds),
          milestoneIds.length > 0
            ? adminDatabases.listDocuments<Submission>(DATABASE_ID, SUBMISSIONS_ID, [
                Query.contains("milestone_id", milestoneIds),
                Query.orderDesc("submitted_at"),
              ])
            : { documents: [] as Submission[] },
        ]);

        const criteriaByRubric = new Map<string, RubricCriteria[]>();
        for (const cr of criteria) {
          const list = criteriaByRubric.get(cr.rubric_id) || [];
          list.push(cr);
          criteriaByRubric.set(cr.rubric_id, list);
        }

        const rubricsByMilestone = new Map<
          string,
          Array<Rubric & { criteria: RubricCriteria[] }>
        >();
        for (const r of rubrics) {
          const list = rubricsByMilestone.get(r.milestone_id) || [];
          list.push({ ...r, criteria: criteriaByRubric.get(r.id) || [] });
          rubricsByMilestone.set(r.milestone_id, list);
        }

        const subsByMilestone = new Map<string, Submission[]>();
        for (const s of allBatchSubs.documents) {
          const list = subsByMilestone.get(s.milestone_id) || [];
          list.push(s);
          subsByMilestone.set(s.milestone_id, list);
        }

        const enrichedMilestones = milestonesDoc.documents.map((m) => {
          const mSubs = subsByMilestone.get(m.id) || [];
          const mySub =
            myTeamIdsInBatch.length > 0
              ? mSubs.find((s) => myTeamIdsInBatch.includes(s.team_id)) || null
              : null;

          return {
            ...m,
            submissions_count: mSubs.length,
            rubrics: rubricsByMilestone.get(m.id) || [],
            my_submission: mySub,
          };
        });

        return c.json({ data: enrichedMilestones });
      } catch (err: unknown) {
        console.error("Error listing milestones:", err);
        return c.json({ data: [] });
      }
    }
  )

  .get(
    "/batches/:batchId/hod-milestone-overview",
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

      const adminDatabases = getAdminDatabases("college:hod-milestone-overview");

      const [milestonesDoc, teamsDoc] = await Promise.all([
        adminDatabases.listDocuments<Milestone>(DATABASE_ID, MILESTONES_ID, [
          Query.equal("batch_id", batchId),
          Query.orderAsc("order_index"),
        ]),
        adminDatabases.listDocuments<AcademicTeam>(DATABASE_ID, ACADEMIC_TEAMS_ID, [
          Query.equal("batch_id", batchId),
          Query.orderAsc("team_code"),
        ]),
      ]);

      const milestones = milestonesDoc.documents;
      const teams = teamsDoc.documents;
      const teamIds = teams.map((t) => t.id);

      if (teams.length === 0 || milestones.length === 0) {
        return c.json({
          data: {
            batch,
            milestones,
            groups: [],
            stats: {
              total_groups: teams.length,
              total_milestones: milestones.length,
              completion_rate_percentage: 0,
              stalled_groups_count: 0,
              overdue_submissions_count: 0,
              pending_faculty_review_count: 0,
            },
          },
        });
      }

      const milestoneIds = milestones.map((m) => m.id);
      const [guidesDoc, teamMembersDoc, userDir, submissionsDoc] = await Promise.all([
        adminDatabases.listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
          Query.contains("team_id", teamIds),
        ]),
        adminDatabases.listDocuments<AcademicTeamMember>(
          DATABASE_ID,
          ACADEMIC_TEAM_MEMBERS_ID,
          [Query.contains("team_id", teamIds)]
        ),
        resolveWorkspaceUserDirectory(adminDatabases, batch.workspace_id),
        adminDatabases.listDocuments<Submission>(DATABASE_ID, SUBMISSIONS_ID, [
          Query.contains("team_id", teamIds),
          Query.contains("milestone_id", milestoneIds),
          Query.orderDesc("submitted_at"),
        ]),
      ]);

      const guideByTeam = new Map<string, string>();
      for (const g of guidesDoc.documents) {
        guideByTeam.set(
          g.team_id,
          userDir.get(g.guide_member_id)?.name || "Assigned Guide"
        );
      }

      const teamRosterMap = new Map<string, { count: number; leadName: string }>();
      for (const tm of teamMembersDoc.documents) {
        const prev = teamRosterMap.get(tm.team_id) || {
          count: 0,
          leadName: "Awaiting Students",
        };
        prev.count += 1;
        if (tm.role === "LEAD") {
          prev.leadName = userDir.get(tm.member_id)?.name || "Student Lead";
        }
        teamRosterMap.set(tm.team_id, prev);
      }

      const submissionMap = new Map<string, Submission>();
      for (const s of submissionsDoc.documents) {
        const key = `${s.team_id}_${s.milestone_id}`;
        if (!submissionMap.has(key)) {
          submissionMap.set(key, s);
        }
      }

      const subIds = Array.from(submissionMap.values()).map((s) => s.id);
      const evaluationScoreMap = await aggregateSubmissionEvaluations(
        adminDatabases,
        subIds
      );

      const now = new Date();
      let totalApprovedCount = 0;
      let totalOverdueCount = 0;
      let totalPendingReviewCount = 0;
      let stalledGroupsCount = 0;

      const groupRows = teams.map((team) => {
        const rosterInfo = teamRosterMap.get(team.id) || {
          count: 0,
          leadName: "Awaiting Students",
        };
        let teamCompletedCount = 0;
        let hasOverdue = false;

        const cells = milestones.map((m) => {
          const sub = submissionMap.get(`${team.id}_${m.id}`);
          const evalData = sub ? evaluationScoreMap.get(sub.id) : undefined;
          const derived = deriveMilestoneEvaluationStatus(m, sub, evalData, now);

          if (derived.status === "APPROVED") {
            teamCompletedCount++;
            totalApprovedCount++;
          } else if (derived.status === "SUBMITTED") {
            totalPendingReviewCount++;
          } else if (derived.status === "OVERDUE") {
            totalOverdueCount++;
            hasOverdue = true;
          }

          return {
            milestone_id: m.id,
            milestone_title: m.title,
            order_index: m.order_index,
            status: derived.status,
            score: derived.score,
            max_marks: Number(m.max_marks) || 100,
            is_overdue: derived.isOverdue,
            submitted_at: sub?.submitted_at || null,
            file_url: sub?.file_url || null,
            version: sub?.version || null,
            remarks: evalData?.remarks || sub?.notes || null,
          };
        });

        if (teamCompletedCount === 0 && hasOverdue) {
          stalledGroupsCount++;
        }

        const resolvedLeadName =
          rosterInfo.leadName &&
          rosterInfo.leadName !== "Awaiting Students" &&
          rosterInfo.leadName !== "No Lead Assigned"
            ? rosterInfo.leadName
            : (team.lead_member_id ? userDir.get(team.lead_member_id)?.name : null) ||
              rosterInfo.leadName;

        return {
          team_id: team.id,
          team_code: team.team_code,
          project_title: team.title,
          guide_name: guideByTeam.get(team.id) || "Not Assigned",
          lead_name: resolvedLeadName,
          member_count: rosterInfo.count,
          milestones: cells,
          completed_count: teamCompletedCount,
        };
      });

      const totalPossible = teams.length * milestones.length;
      const completionRate =
        totalPossible > 0 ? Math.round((totalApprovedCount / totalPossible) * 100) : 0;

      return c.json({
        data: {
          batch,
          milestones,
          groups: groupRows,
          stats: {
            total_groups: teams.length,
            total_milestones: milestones.length,
            completion_rate_percentage: completionRate,
            stalled_groups_count: stalledGroupsCount,
            overdue_submissions_count: totalOverdueCount,
            pending_faculty_review_count: totalPendingReviewCount,
          },
        },
      });
    }
  )

  .get(
    "/teams/:teamId/milestones",
    withWorkspaceAuth({ resource: "team" }),
    async (c) => {
      const user = c.get("user");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");
      const { teamId } = c.req.param();
      const { team, batch } = c.get("resolvedResource") as {
        team: AcademicTeam;
        batch: Batch;
      };

      const adminDatabases = getAdminDatabases("college:team-milestones");
      const isHod = isHodActor(profile, permissions, collegePersona);

      await assertTeamMemberOrGuide(
        adminDatabases,
        teamId,
        member.id,
        isHod,
        user.$id
      );

      const [milestonesDoc, submissionsDoc] = await Promise.all([
        adminDatabases.listDocuments<Milestone>(DATABASE_ID, MILESTONES_ID, [
          Query.equal("batch_id", team.batch_id),
          Query.orderAsc("order_index"),
        ]),
        adminDatabases.listDocuments<Submission>(DATABASE_ID, SUBMISSIONS_ID, [
          Query.equal("team_id", teamId),
          Query.orderDesc("submitted_at"),
        ]),
      ]);

      const milestoneIds = milestonesDoc.documents.map((m) => m.id);
      const latestSubByMilestone = new Map<string, Submission>();
      for (const s of submissionsDoc.documents) {
        if (!latestSubByMilestone.has(s.milestone_id)) {
          latestSubByMilestone.set(s.milestone_id, s);
        }
      }

      const subIds = Array.from(latestSubByMilestone.values()).map((s) => s.id);
      const [{ criteriaByMilestone }, evalMap] = await Promise.all([
        fetchMilestoneRubricsAndCriteria(adminDatabases, milestoneIds),
        aggregateSubmissionEvaluations(adminDatabases, subIds),
      ]);

      const now = new Date();
      const items: TeamMilestoneItem[] = milestonesDoc.documents.map((m) => {
        const sub = latestSubByMilestone.get(m.id);
        const evData = sub ? evalMap.get(sub.id) : undefined;
        const derived = deriveMilestoneEvaluationStatus(m, sub, evData, now);

        return {
          id: m.id,
          batch_id: m.batch_id,
          title: m.title,
          description: m.description || null,
          due_date: m.due_date || null,
          max_marks: Number(m.max_marks) || 100,
          order_index: m.order_index,
          status: derived.status,
          submission: sub
            ? {
                id: sub.id,
                file_url: sub.file_url || null,
                notes: sub.notes || null,
                status: sub.status as "DRAFT" | "SUBMITTED" | "CHANGES_REQUESTED" | "APPROVED",
                submitted_at: sub.submitted_at,
                version: sub.version || 1,
              }
            : null,
          grade: evData
            ? {
                score: evData.totalScore,
                total_score: evData.totalScore,
                remarks: evData.remarks || null,
                graded_at: evData.gradedAt,
              }
            : null,
          is_overdue: derived.isOverdue,
          countdown_label: derived.countdownLabel,
          rubric_criteria: (criteriaByMilestone.get(m.id) || []).map((cr) => ({
            id: cr.id,
            title: cr.title,
            max_score: cr.max_score,
          })),
        };
      });

      return c.json({
        data: {
          team,
          batch,
          milestones: items,
        },
      });
    }
  )

  .post(
    "/batches/:batchId/milestones",
    withWorkspaceAuth({ resource: "batch", permission: "college:milestones.manage" }),
    zValidator("json", createMilestoneSchema),
    async (c) => {
      const { batchId } = c.req.param();
      const { title, description, dueDate, orderIndex, maxMarks, criteria } =
        c.req.valid("json");

      const adminDatabases = getAdminDatabases("college:create-milestone");

      const milestoneId = ID.unique();
      const newMilestone = await adminDatabases.createDocument<Milestone>(
        DATABASE_ID,
        MILESTONES_ID,
        milestoneId,
        {
          id: milestoneId,
          batch_id: batchId,
          title,
          description: description ? sanitizeHtml(description) : null,
          due_date: dueDate ? dueDate.toISOString() : null,
          order_index: orderIndex,
          max_marks: maxMarks,
          created_at: new Date().toISOString(),
        }
      );

      if (criteria && criteria.length > 0) {
        const rubricId = ID.unique();
        await adminDatabases.createDocument<Rubric>(DATABASE_ID, RUBRICS_ID, rubricId, {
          id: rubricId,
          milestone_id: milestoneId,
          title: `${title} Evaluation Rubric`,
          total_weightage: maxMarks,
          created_at: new Date().toISOString(),
        });

        let cIndex = 0;
        for (const crit of criteria) {
          await adminDatabases.createDocument<RubricCriteria>(
            DATABASE_ID,
            RUBRIC_CRITERIA_ID,
            ID.unique(),
            {
              rubric_id: rubricId,
              title: crit.title,
              description: crit.description || null,
              max_score: crit.maxScore,
              order_index: cIndex++,
            }
          );
        }
      }

      return c.json({ data: newMilestone });
    }
  );

export default app;
