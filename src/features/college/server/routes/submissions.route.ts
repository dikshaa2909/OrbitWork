import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";

import { DATABASE_ID, EVALUATIONS_ID, SUBMISSIONS_ID } from "@/config";
import {
  createSubmissionSchema,
  gradeSubmissionSchema,
  type Batch,
  type Evaluation,
  type Milestone,
  type Submission,
} from "@/features/college/types";
import { withWorkspaceAuth } from "@/lib/auth-middleware";
import { sanitizeHtml } from "@/lib/sanitize";
import { ID, Query, getAdminDatabases } from "@/lib/supabase";
import {
  assertAssignedGuide,
  assertTeamInWorkspace,
  assertTeamMemberOrGuide,
  isHodActor,
} from "../services/auth-guards";
import {
  aggregateSubmissionEvaluations,
  fetchMilestoneRubricsAndCriteria,
} from "../services/milestone-evaluation.service";

const app = new Hono()
  .post(
    "/milestones/:milestoneId/submit",
    withWorkspaceAuth({ resource: "milestone", permission: "college:submissions.submit" }),
    zValidator("json", createSubmissionSchema),
    async (c) => {
      const user = c.get("user");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");
      const workspaceId = c.get("workspaceId");
      const { milestoneId } = c.req.param();
      const { teamId, notes, fileUrl } = c.req.valid("json");
      const { milestone } = c.get("resolvedResource") as {
        milestone: Milestone;
        batch: Batch;
      };

      const adminDatabases = getAdminDatabases("college:submit-milestone");
      const isHod = isHodActor(profile, permissions, collegePersona);

      // Verify team exists in workspace AND belongs to milestone's batch
      const { team } = await assertTeamInWorkspace(adminDatabases, teamId, workspaceId);
      if (team.batch_id !== milestone.batch_id) {
        return c.json(
          { error: "Team does not belong to the batch for this milestone" },
          400
        );
      }

      // Verify caller belongs to this academic team (or is assigned guide / HOD)
      await assertTeamMemberOrGuide(
        adminDatabases,
        teamId,
        member.id,
        isHod,
        user.$id
      );

      // Check existing versions and block overwriting already APPROVED submissions
      const pastSubs = await adminDatabases.listDocuments<Submission>(
        DATABASE_ID,
        SUBMISSIONS_ID,
        [
          Query.equal("milestone_id", milestoneId),
          Query.equal("team_id", teamId),
          Query.orderDesc("version"),
        ]
      );

      if (pastSubs.documents.some((s) => s.status === "APPROVED")) {
        return c.json(
          { error: "Milestone submission has already been approved and cannot be overwritten" },
          409
        );
      }

      const nextVersion =
        pastSubs.documents.length > 0 ? pastSubs.documents[0].version + 1 : 1;

      const subId = ID.unique();
      const sanitizedNotes = notes ? sanitizeHtml(notes) : null;
      const newSubmission = await adminDatabases.createDocument<Submission>(
        DATABASE_ID,
        SUBMISSIONS_ID,
        subId,
        {
          id: subId,
          milestone_id: milestoneId,
          team_id: teamId,
          status: "SUBMITTED",
          notes: sanitizedNotes,
          file_url: fileUrl,
          version: nextVersion,
          submitted_at: new Date().toISOString(),
          submitted_by: member.id,
        }
      );

      return c.json({ data: newSubmission });
    }
  )

  .get(
    "/submissions/:submissionId/rubrics",
    withWorkspaceAuth({ resource: "submission" }),
    async (c) => {
      const user = c.get("user");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");
      const { submissionId } = c.req.param();
      const { submission } = c.get("resolvedResource") as {
        submission: Submission;
      };

      const adminDatabases = getAdminDatabases("college:get-submission-rubrics");
      const isHod = isHodActor(profile, permissions, collegePersona);

      await assertTeamMemberOrGuide(
        adminDatabases,
        submission.team_id,
        member.id,
        isHod,
        user.$id
      );

      const [{ rubrics, criteria }, aggregated] = await Promise.all([
        fetchMilestoneRubricsAndCriteria(adminDatabases, [submission.milestone_id]),
        aggregateSubmissionEvaluations(adminDatabases, [submissionId]),
      ]);

      const entryByCriterionId = new Map<
        string,
        { score: number; feedback?: string | null }
      >();
      const agg = aggregated.get(submissionId);
      if (agg) {
        for (const entry of agg.entries) {
          entryByCriterionId.set(entry.rubric_criteria_id, {
            score: entry.score,
            feedback: entry.feedback,
          });
        }
      }

      const enrichedRubrics = rubrics.map((r) => ({
        ...r,
        criteria: criteria
          .filter((crit) => crit.rubric_id === r.id)
          .map((crit) => {
            const evalEntry = entryByCriterionId.get(crit.id);
            return {
              ...crit,
              current_score: evalEntry?.score ?? null,
              feedback: evalEntry?.feedback ?? null,
            };
          }),
      }));

      return c.json({
        data: {
          submission,
          rubrics: enrichedRubrics,
        },
      });
    }
  )

  .post(
    "/submissions/:submissionId/grade",
    withWorkspaceAuth({ resource: "submission", permission: "college:evaluations.grade" }),
    zValidator("json", gradeSubmissionSchema),
    async (c) => {
      const user = c.get("user");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const permissions = c.get("permissions");
      const collegePersona = c.get("collegePersona");
      const { submissionId } = c.req.param();
      const { grades, status } = c.req.valid("json");
      const { submission } = c.get("resolvedResource") as {
        submission: Submission;
      };

      const adminDatabases = getAdminDatabases("college:grade-submission");
      const isHod = isHodActor(profile, permissions, collegePersona);

      await assertAssignedGuide(
        adminDatabases,
        submission.team_id,
        member.id,
        isHod,
        user.$id
      );

      // Verify every rubricCriteriaId belongs to this submission's milestone rubric and is within bounds
      const { criteriaById } = await fetchMilestoneRubricsAndCriteria(
        adminDatabases,
        [submission.milestone_id]
      );

      for (const grade of grades) {
        const criterion = criteriaById.get(grade.rubricCriteriaId);
        if (!criterion) {
          return c.json(
            {
              error: `Invalid rubric criterion '${grade.rubricCriteriaId}' for this milestone`,
            },
            400
          );
        }
        const maxScore = Number(criterion.max_score) || 0;
        if (grade.score < 0 || grade.score > maxScore) {
          return c.json(
            {
              error: `Score for '${criterion.title}' must be between 0 and ${maxScore}`,
            },
            400
          );
        }
      }

      // Upsert canonical single evaluation row per (submission_id, rubric_criteria_id)
      const now = new Date().toISOString();
      for (const grade of grades) {
        const existing = await adminDatabases.listDocuments<Evaluation>(
          DATABASE_ID,
          EVALUATIONS_ID,
          [
            Query.equal("submission_id", submissionId),
            Query.equal("rubric_criteria_id", grade.rubricCriteriaId),
          ]
        );

        const sanitizedFeedback = grade.feedback ? sanitizeHtml(grade.feedback) : null;

        if (existing.documents.length > 0) {
          const [primary, ...duplicates] = existing.documents;
          await adminDatabases.updateDocument(
            DATABASE_ID,
            EVALUATIONS_ID,
            primary.id,
            {
              evaluator_member_id: member.id,
              score: grade.score,
              feedback: sanitizedFeedback,
            }
          );
          for (const dup of duplicates) {
            await adminDatabases
              .deleteDocument(DATABASE_ID, EVALUATIONS_ID, dup.id)
              .catch(() => null);
          }
        } else {
          await adminDatabases.createDocument<Evaluation>(
            DATABASE_ID,
            EVALUATIONS_ID,
            ID.unique(),
            {
              submission_id: submissionId,
              evaluator_member_id: member.id,
              rubric_criteria_id: grade.rubricCriteriaId,
              score: grade.score,
              feedback: sanitizedFeedback,
              created_at: now,
            }
          );
        }
      }

      await adminDatabases.updateDocument(DATABASE_ID, SUBMISSIONS_ID, submissionId, {
        status,
      });

      return c.json({ data: { submissionId, status, graded: true } });
    }
  );

export default app;
