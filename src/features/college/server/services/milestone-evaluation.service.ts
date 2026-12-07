import {
  DATABASE_ID,
  EVALUATIONS_ID,
  RUBRICS_ID,
  RUBRIC_CRITERIA_ID,
} from "@/config";
import type {
  Evaluation,
  Milestone,
  Rubric,
  RubricCriteria,
  Submission,
  TeamMilestoneItem,
} from "@/features/college/types";
import type { Databases } from "@/lib/supabase";
import { containsFilter, orderAscFilter } from "@/lib/workspace-member";

export interface MilestoneCriterionSummary {
  id: string;
  title: string;
  description?: string | null;
  max_score: number;
}

export interface AggregatedSubmissionEvaluation {
  totalScore: number;
  remarks: string | null;
  gradedAt: string;
  evaluatorId: string;
  entries: Array<{
    rubric_criteria_id: string;
    score: number;
    feedback?: string | null;
  }>;
}

export async function fetchMilestoneRubricsAndCriteria(
  databases: Databases,
  milestoneIds: string[]
): Promise<{
  rubrics: Rubric[];
  criteria: RubricCriteria[];
  criteriaByMilestone: Map<string, MilestoneCriterionSummary[]>;
  criteriaById: Map<string, RubricCriteria & { milestone_id: string }>;
}> {
  const uniqueIds = Array.from(new Set(milestoneIds.filter(Boolean)));
  const criteriaByMilestone = new Map<string, MilestoneCriterionSummary[]>();
  const criteriaById = new Map<string, RubricCriteria & { milestone_id: string }>();

  if (uniqueIds.length === 0) {
    return { rubrics: [], criteria: [], criteriaByMilestone, criteriaById };
  }

  const rubricsDoc = await databases
    .listDocuments<Rubric>(DATABASE_ID, RUBRICS_ID, [
      containsFilter("milestone_id", uniqueIds),
    ])
    .catch(() => ({ documents: [] as Rubric[] }));

  const rubricIds = rubricsDoc.documents.map((r) => r.id);
  const rubricToMilestone = new Map<string, string>();
  for (const r of rubricsDoc.documents) {
    rubricToMilestone.set(r.id, r.milestone_id);
  }

  if (rubricIds.length === 0) {
    return {
      rubrics: rubricsDoc.documents,
      criteria: [],
      criteriaByMilestone,
      criteriaById,
    };
  }

  const criteriaDoc = await databases
    .listDocuments<RubricCriteria>(DATABASE_ID, RUBRIC_CRITERIA_ID, [
      containsFilter("rubric_id", rubricIds),
      orderAscFilter("order_index"),
    ])
    .catch(() => ({ documents: [] as RubricCriteria[] }));

  for (const c of criteriaDoc.documents) {
    const mId = rubricToMilestone.get(c.rubric_id);
    if (!mId) continue;

    criteriaById.set(c.id, { ...c, milestone_id: mId });
    const list = criteriaByMilestone.get(mId) || [];
    list.push({
      id: c.id,
      title: c.title,
      description: c.description || null,
      max_score: Number(c.max_score) || 25,
    });
    criteriaByMilestone.set(mId, list);
  }

  return {
    rubrics: rubricsDoc.documents,
    criteria: criteriaDoc.documents,
    criteriaByMilestone,
    criteriaById,
  };
}

/**
 * Fetches and aggregates evaluation rows for submissions while deduplicating by
 * `(submission_id, rubric_criteria_id)` so historical duplicate evaluator rows
 * never double-count totals.
 */
export async function aggregateSubmissionEvaluations(
  databases: Databases,
  submissionIds: string[]
): Promise<Map<string, AggregatedSubmissionEvaluation>> {
  const result = new Map<string, AggregatedSubmissionEvaluation>();
  const uniqueIds = Array.from(new Set(submissionIds.filter(Boolean)));
  if (uniqueIds.length === 0) return result;

  const evaluationsDoc = await databases
    .listDocuments<Evaluation>(DATABASE_ID, EVALUATIONS_ID, [
      containsFilter("submission_id", uniqueIds),
    ])
    .catch(() => ({ documents: [] as Evaluation[] }));

  // Keep latest row per (submission_id, rubric_criteria_id)
  const dedupedBySubAndCriterion = new Map<string, Map<string, Evaluation>>();
  for (const ev of evaluationsDoc.documents) {
    let byCriterion = dedupedBySubAndCriterion.get(ev.submission_id);
    if (!byCriterion) {
      byCriterion = new Map<string, Evaluation>();
      dedupedBySubAndCriterion.set(ev.submission_id, byCriterion);
    }
    const prev = byCriterion.get(ev.rubric_criteria_id);
    if (!prev || new Date(ev.created_at).getTime() >= new Date(prev.created_at).getTime()) {
      byCriterion.set(ev.rubric_criteria_id, ev);
    }
  }

  dedupedBySubAndCriterion.forEach((byCriterion, subId) => {
    let totalScore = 0;
    let remarks: string | null = null;
    let gradedAt = "";
    let evaluatorId = "";
    const entries: AggregatedSubmissionEvaluation["entries"] = [];

    byCriterion.forEach((ev) => {
      const score = Number(ev.score) || 0;
      totalScore += score;
      if (ev.feedback && !remarks) remarks = ev.feedback;
      if (!gradedAt || ev.created_at > gradedAt) {
        gradedAt = ev.created_at;
        evaluatorId = ev.evaluator_member_id;
      }
      entries.push({
        rubric_criteria_id: ev.rubric_criteria_id,
        score,
        feedback: ev.feedback || null,
      });
    });

    result.set(subId, {
      totalScore,
      remarks,
      gradedAt,
      evaluatorId,
      entries,
    });
  });

  return result;
}

export function deriveMilestoneEvaluationStatus(
  milestone: Milestone,
  sub: Submission | undefined,
  evalData: AggregatedSubmissionEvaluation | undefined,
  now: Date
): {
  status: TeamMilestoneItem["status"];
  score: number | null;
  isOverdue: boolean;
  countdownLabel: string;
} {
  const hasActiveSubmission = Boolean(
    sub &&
      (sub.status === "APPROVED" ||
        sub.status === "SUBMITTED" ||
        (sub.status as string) === "UNDER_REVIEW")
  );
  const isOverdue = Boolean(
    milestone.due_date && new Date(milestone.due_date) < now && !hasActiveSubmission
  );

  let status: TeamMilestoneItem["status"] = "NOT_SUBMITTED";
  let score: number | null = null;

  if (sub) {
    if (sub.status === "APPROVED") {
      status = "APPROVED";
      score = evalData ? evalData.totalScore : Number(milestone.max_marks);
    } else if (sub.status === "CHANGES_REQUESTED") {
      status = "CHANGES_REQUESTED";
      score = evalData ? evalData.totalScore : null;
    } else {
      status = "SUBMITTED";
    }
  } else if (isOverdue) {
    status = "OVERDUE";
  }

  let countdownLabel = "No deadline set";
  if (sub?.status === "APPROVED") {
    countdownLabel =
      evalData?.totalScore !== undefined && evalData?.totalScore !== null
        ? `Approved (${evalData.totalScore}/${Number(milestone.max_marks) || 100})`
        : "Approved";
  } else if (sub?.status === "SUBMITTED") {
    countdownLabel = "Under Guide Review";
  } else if (sub?.status === "CHANGES_REQUESTED") {
    countdownLabel = "Changes Requested";
  } else if (milestone.due_date) {
    const due = new Date(milestone.due_date);
    const diffDays = Math.ceil((due.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) {
      countdownLabel = `Overdue by ${Math.abs(diffDays)} day${Math.abs(diffDays) === 1 ? "" : "s"}`;
    } else if (diffDays === 0) {
      countdownLabel = "Due today";
    } else {
      countdownLabel = `Due in ${diffDays} day${diffDays === 1 ? "" : "s"}`;
    }
  }

  return { status, score, isOverdue, countdownLabel };
}
