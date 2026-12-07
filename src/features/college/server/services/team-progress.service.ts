import {
  ACADEMIC_TEAMS_ID,
  BATCHES_ID,
  DATABASE_ID,
  TASKS_ID,
  TEAM_GUIDES_ID,
} from "@/config";
import type {
  AcademicTeam,
  Batch,
  GuideTaskVerificationItem,
  TeamGuide,
} from "@/features/college/types";
import { TaskStatus, type Task } from "@/features/tasks/types";
import { Query, type Databases } from "@/lib/supabase";
import { assertBatchInWorkspace } from "./auth-guards";
import { resolveWorkspaceUserDirectory } from "./user-enrichment.service";

export interface TeamTaskMetrics {
  total_tasks: number;
  completed_tasks: number;
  pending_review_tasks: number;
  progress_percentage: number;
}

export function computeTeamTaskMetrics(teamTasks: Task[]): TeamTaskMetrics {
  const total_tasks = teamTasks.length;
  const completed_tasks = teamTasks.filter(
    (task) => task.status === TaskStatus.DONE || task.verification_status === "APPROVED"
  ).length;
  const pending_review_tasks = teamTasks.filter(
    (task) =>
      task.verification_status === "PENDING_GUIDE_REVIEW" ||
      task.status === TaskStatus.IN_REVIEW
  ).length;
  const progress_percentage =
    total_tasks > 0 ? Math.round((completed_tasks / total_tasks) * 100) : 0;

  return {
    total_tasks,
    completed_tasks,
    pending_review_tasks,
    progress_percentage,
  };
}

export async function fetchWorkspaceBatchTeamIds(
  databases: Databases,
  workspaceId: string,
  options: {
    batchId?: string;
    memberId: string;
    userId: string;
    isHod: boolean;
  }
): Promise<{ batchIds: string[]; teams: AcademicTeam[] }> {
  const { batchId, memberId, userId, isHod } = options;

  let batchIds: string[] = [];
  if (batchId && batchId !== "ALL") {
    await assertBatchInWorkspace(databases, batchId, workspaceId);
    batchIds = [batchId];
  } else {
    const batchesDoc = await databases.listDocuments<Batch>(DATABASE_ID, BATCHES_ID, [
      Query.equal("workspace_id", workspaceId),
    ]);
    batchIds = batchesDoc.documents.map((b) => b.id);
  }

  if (batchIds.length === 0) {
    return { batchIds: [], teams: [] };
  }

  if (isHod) {
    const allTeams = await databases.listDocuments<AcademicTeam>(
      DATABASE_ID,
      ACADEMIC_TEAMS_ID,
      [Query.contains("batch_id", batchIds), Query.orderAsc("team_code")]
    );
    return { batchIds, teams: allTeams.documents };
  }

  const guideIdentifiers = Array.from(new Set([memberId, userId].filter(Boolean)));
  const guideDoc = await databases.listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
    Query.contains("guide_member_id", guideIdentifiers),
  ]);

  const myTeamIds = Array.from(new Set(guideDoc.documents.map((g) => g.team_id)));
  if (myTeamIds.length === 0) {
    return { batchIds, teams: [] };
  }

  const batchTeams = await databases.listDocuments<AcademicTeam>(
    DATABASE_ID,
    ACADEMIC_TEAMS_ID,
    [
      Query.contains("batch_id", batchIds),
      Query.contains("id", myTeamIds),
      Query.orderAsc("team_code"),
    ]
  );

  return { batchIds, teams: batchTeams.documents };
}

export async function fetchGuideVerificationQueueItems(params: {
  databases: Databases;
  workspaceId: string;
  batchId?: string;
  userId: string;
  memberId: string;
  isHod: boolean;
}): Promise<GuideTaskVerificationItem[]> {
  const { databases, workspaceId, batchId, userId, memberId, isHod } = params;

  const { teams } = await fetchWorkspaceBatchTeamIds(databases, workspaceId, {
    batchId,
    memberId,
    userId,
    isHod,
  });

  const projectIds = teams.map((t) => t.project_id).filter(Boolean) as string[];
  if (projectIds.length === 0) {
    return [];
  }

  const teamByProjectId = new Map<string, AcademicTeam>();
  for (const t of teams) {
    if (t.project_id) teamByProjectId.set(t.project_id, t);
  }

  const allTasksDoc = await databases.listDocuments<Task>(DATABASE_ID, TASKS_ID, [
    Query.contains("projectId", projectIds),
  ]);

  const pendingTasks = allTasksDoc.documents.filter(
    (t) =>
      t.status === TaskStatus.IN_REVIEW ||
      t.verification_status === "PENDING_GUIDE_REVIEW" ||
      (t as unknown as { review_status?: string }).review_status === "READY_FOR_REVIEW"
  );

  const assigneeIds = Array.from(new Set(pendingTasks.map((t) => t.assigneeId).filter(Boolean)));
  const userDir = await resolveWorkspaceUserDirectory(databases, workspaceId, assigneeIds);

  return pendingTasks.map((task) => {
    const team = teamByProjectId.get(task.projectId);
    const tAny = task as unknown as {
      review_status?: string;
      submission_notes?: string | null;
      submission_file_url?: string | null;
      submitted_for_review_at?: string | null;
      reviewer_feedback?: string | null;
    };

    return {
      id: task.$id || task.id,
      name: task.name,
      status: task.status,
      verification_status: task.verification_status || "PENDING_GUIDE_REVIEW",
      review_status:
        (tAny.review_status as GuideTaskVerificationItem["review_status"]) ||
        "READY_FOR_REVIEW",
      submission_notes: tAny.submission_notes || null,
      submission_file_url: tAny.submission_file_url || null,
      submitted_for_review_at: tAny.submitted_for_review_at || null,
      reviewer_feedback: tAny.reviewer_feedback || task.guide_feedback || null,
      guide_feedback: task.guide_feedback || null,
      verified_at: task.verified_at || null,
      verified_by: task.verified_by || null,
      due_date: task.dueDate,
      team_id: team?.id || "",
      team_code: team?.team_code || "GRP",
      team_title: team?.title || "Academic Project",
      assignee_name: userDir.get(task.assigneeId)?.name || "Student",
    };
  });
}
