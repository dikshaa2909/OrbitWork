import { Hono } from "hono";
import { z } from "zod";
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
import type {
  AcademicTeam,
  AcademicTeamMember,
  Batch,
  Milestone,
  Submission,
  TeamGuide,
} from "@/features/college/types";
import { TaskStatus, type Task } from "@/features/tasks/types";
import { withWorkspaceAuth } from "@/lib/auth-middleware";
import { Query, getAdminDatabases, getSupabaseAdminClient } from "@/lib/supabase";
import { computeTeamTaskMetrics } from "../services/team-progress.service";
import { resolveWorkspaceUserDirectory } from "../services/user-enrichment.service";

const app = new Hono()
  .get(
    "/workspaces/:workspaceId/persona",
    withWorkspaceAuth({ includeCollegePersona: true }),
    async (c) => {
      const collegePersona = c.get("collegePersona");
      return c.json({ data: collegePersona });
    }
  )
  .get(
    "/student/my-group",
    zValidator("query", z.object({ workspaceId: z.string() })),
    withWorkspaceAuth(),
    async (c) => {
      const workspaceId = c.get("workspaceId");
      const member = c.get("member");
      const memberId = member.id;
      const adminDatabases = getAdminDatabases("college:student-group");

      const teamMemberships = await adminDatabases.listDocuments<AcademicTeamMember>(
        DATABASE_ID,
        ACADEMIC_TEAM_MEMBERS_ID,
        [Query.equal("member_id", memberId), Query.limit(1)]
      );

      let teamId: string | null = null;
      let memberRole: "LEAD" | "MEMBER" = "MEMBER";

      if (teamMemberships.total > 0) {
        teamId = teamMemberships.documents[0].team_id;
        memberRole = teamMemberships.documents[0].role;
      } else {
        const leadTeams = await adminDatabases.listDocuments<AcademicTeam>(
          DATABASE_ID,
          ACADEMIC_TEAMS_ID,
          [Query.equal("lead_member_id", memberId), Query.limit(1)]
        );
        if (leadTeams.total > 0) {
          teamId = leadTeams.documents[0].id;
          memberRole = "LEAD";
        }
      }

      if (!teamId) {
        return c.json({ data: null });
      }

      const team = await adminDatabases.getDocument<AcademicTeam>(
        DATABASE_ID,
        ACADEMIC_TEAMS_ID,
        teamId
      );

      const [batch, guidesDoc, membersDoc, milestonesDoc, tasksDoc, submissionsDoc] =
        await Promise.all([
          adminDatabases
            .getDocument<Batch>(DATABASE_ID, BATCHES_ID, team.batch_id)
            .catch(() => null),
          adminDatabases.listDocuments<TeamGuide>(DATABASE_ID, TEAM_GUIDES_ID, [
            Query.equal("team_id", team.id),
          ]),
          adminDatabases.listDocuments<AcademicTeamMember>(
            DATABASE_ID,
            ACADEMIC_TEAM_MEMBERS_ID,
            [Query.equal("team_id", team.id)]
          ),
          adminDatabases.listDocuments<Milestone>(DATABASE_ID, MILESTONES_ID, [
            Query.equal("batch_id", team.batch_id),
            Query.orderAsc("order_index"),
          ]),
          team.project_id
            ? adminDatabases.listDocuments<Task>(DATABASE_ID, TASKS_ID, [
                Query.equal("projectId", team.project_id),
                Query.orderAsc("position"),
              ])
            : { documents: [] as Task[], total: 0 },
          adminDatabases.listDocuments<Submission>(DATABASE_ID, SUBMISSIONS_ID, [
            Query.equal("team_id", team.id),
            Query.orderDesc("submitted_at"),
            Query.limit(5),
          ]),
        ]);

      // Ensure backing project exists in the team's workspace
      if (!team.project_id && batch?.workspace_id === workspaceId) {
        try {
          const { data: proj } = await getSupabaseAdminClient()
            .from("projects")
            .insert({
              name: `${team.team_code} - ${team.title}`,
              workspaceId,
            })
            .select()
            .single();
          if (proj) {
            team.project_id = proj.id;
            await getSupabaseAdminClient()
              .from("academic_teams")
              .update({ project_id: proj.id })
              .eq("id", team.id);
          }
        } catch {
          // ignore fallback error
        }
      }

      const rosterMemberIds = membersDoc.documents.map((m) => m.member_id);
      if (team.lead_member_id && !rosterMemberIds.includes(team.lead_member_id)) {
        rosterMemberIds.push(team.lead_member_id);
      }

      const guideId = guidesDoc.total > 0 ? guidesDoc.documents[0].guide_member_id : null;
      const allRelatedIds = Array.from(
        new Set([...rosterMemberIds, guideId].filter(Boolean) as string[])
      );

      const userMap = await resolveWorkspaceUserDirectory(
        adminDatabases,
        workspaceId,
        allRelatedIds
      );
      const guideName = guideId
        ? userMap.get(guideId)?.name || "Faculty Guide"
        : "Not Assigned";

      const isActorLead = Boolean(
        team.lead_member_id ? team.lead_member_id === memberId : memberRole === "LEAD"
      );

      const rosterMembers = rosterMemberIds.map((mId) => {
        const u = userMap.get(mId);
        const isOfficialLead = team.lead_member_id
          ? mId === team.lead_member_id
          : membersDoc.documents.find((doc) => doc.member_id === mId)?.role === "LEAD";
        return {
          id: mId,
          memberId: mId,
          name: u?.name || "Student",
          email: u?.email || "",
          role: isOfficialLead ? ("LEAD" as const) : ("MEMBER" as const),
          isLead: isOfficialLead,
        };
      });

      const tasksWithFeedback = tasksDoc.documents.filter((t) => t.guide_feedback);
      const latestFeedback =
        tasksWithFeedback.length > 0
          ? tasksWithFeedback[tasksWithFeedback.length - 1].guide_feedback
          : null;

      const now = new Date();
      const upcomingMilestone =
        milestonesDoc.documents.find((m) => !m.due_date || new Date(m.due_date) >= now) ||
        milestonesDoc.documents[milestonesDoc.documents.length - 1] ||
        null;

      const metrics = computeTeamTaskMetrics(tasksDoc.documents);

      return c.json({
        data: {
          team: {
            id: team.id,
            team_code: team.team_code,
            title: team.title,
            abstract: team.abstract,
            project_id: team.project_id,
            batch_id: team.batch_id,
          },
          batch: batch
            ? {
                id: batch.id,
                name: batch.name,
                department: batch.department,
                academic_year: batch.academic_year,
              }
            : null,
          userRole: isActorLead ? "LEAD" : "MEMBER",
          isLead: isActorLead,
          guide: { id: guideId, name: guideName },
          roster: rosterMembers,
          progressPercentage: metrics.progress_percentage,
          totalTasks: metrics.total_tasks,
          completedTasks: metrics.completed_tasks,
          pendingTasks: tasksDoc.documents.filter(
            (t) =>
              t.verification_status === "PENDING_GUIDE_REVIEW" ||
              t.status === TaskStatus.IN_REVIEW
          ).length,
          tasks: tasksDoc.documents,
          milestones: milestonesDoc.documents,
          upcomingMilestone,
          recentSubmissions: submissionsDoc.documents,
          latestFeedback,
        },
      });
    }
  );

export default app;
