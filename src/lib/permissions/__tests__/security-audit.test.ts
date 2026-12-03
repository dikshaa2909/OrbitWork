import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

import { enforceCollegeTaskGate, isAssignedGuideForProject } from "@/features/tasks/server/college-gate";
import { TaskStatus } from "@/features/tasks/types";
import { Workspace } from "@/features/workspaces/types";
import { queryKeys } from "@/lib/query-keys";
import { HIERARCHY_LEVELS } from "@/lib/permissions/catalog";
import type { MemberPermissionProfile } from "@/lib/permissions/engine";
import type { Databases } from "@/lib/supabase";

const collegeWorkspace: Workspace = {
  $id: "ws-college-1",
  id: "ws-college-1",
  created_at: "",
  updated_at: "",
  $createdAt: "",
  $updatedAt: "",
  name: "CS Capstone Dept",
  imageUrl: "",
  inviteCode: "ABC",
  userId: "auth-owner-uuid",
  type: "COLLEGE",
};

const startupWorkspace: Workspace = {
  ...collegeWorkspace,
  $id: "ws-startup-1",
  id: "ws-startup-1",
  type: "STARTUP",
};

const studentProfile: MemberPermissionProfile = {
  id: "mem-student-text-id",
  userId: "auth-student-uuid",
  workspaceId: "ws-college-1",
  role: {
    name: "Member",
    level: HIERARCHY_LEVELS.MEMBER,
    isSystem: true,
    permissions: ["tasks:create", "tasks:transition"],
  },
};

const teamLeadLevel10FakeVerifyProfile: MemberPermissionProfile = {
  id: "mem-lead-text-id",
  userId: "auth-lead-uuid",
  workspaceId: "ws-college-1",
  role: {
    name: "Team Lead",
    level: 10, // Previously bypassed naive level <= 10 gate!
    isSystem: false,
    permissions: ["tasks:create", "tasks:transition", "college:groups.lead"],
  },
};

const guideProfile: MemberPermissionProfile = {
  id: "mem-guide-text-id",
  userId: "auth-guide-uuid",
  workspaceId: "ws-college-1",
  role: {
    name: "Project Manager",
    level: HIERARCHY_LEVELS.PROJECT_MANAGER,
    isSystem: true,
    permissions: ["tasks:create", "tasks:transition"],
  },
};

const hodProfile: MemberPermissionProfile = {
  id: "mem-hod-text-id",
  userId: "auth-hod-uuid",
  workspaceId: "ws-college-1",
  isWorkspaceOwner: true,
  role: {
    name: "Owner",
    level: HIERARCHY_LEVELS.OWNER,
    isSystem: true,
    permissions: [],
  },
};

function makeMockDatabases(guidesForTeam: Record<string, string[]>): Databases {
  return {
    async listDocuments(_dbId: string, collectionId: string, queries?: unknown[]) {
      const qStr = JSON.stringify(queries || []);
      if (collectionId === "academic_teams") {
        if (qStr.includes("proj-team-1")) {
          return { total: 1, documents: [{ $id: "team-1", id: "team-1", project_id: "proj-team-1" }] };
        }
        return { total: 0, documents: [] };
      }
      if (collectionId === "team_guides") {
        const assigned = guidesForTeam["team-1"] || [];
        const matched = assigned.some((gId) => qStr.includes(gId));
        return { total: matched ? 1 : 0, documents: matched ? [{ $id: "tg-1" }] : [] };
      }
      return { total: 0, documents: [] };
    },
  } as unknown as Databases;
}

test("College gate intercepts Student & TeamLead DONE attempts -> IN_REVIEW", async () => {
  const db = makeMockDatabases({ "team-1": ["mem-guide-text-id"] });

  const studentDecision = await enforceCollegeTaskGate({
    databases: db,
    workspace: collegeWorkspace,
    profile: studentProfile,
    projectId: "proj-team-1",
    requestedStatus: TaskStatus.DONE,
    nowIso: "2026-01-01T00:00:00.000Z",
  });
  assert.strictEqual(studentDecision.status, TaskStatus.IN_REVIEW);
  assert.strictEqual(studentDecision.verified_by, null);
  assert.strictEqual(studentDecision.isGateIntercepted, true);

  const leadDecision = await enforceCollegeTaskGate({
    databases: db,
    workspace: collegeWorkspace,
    profile: teamLeadLevel10FakeVerifyProfile,
    projectId: "proj-team-1",
    requestedStatus: TaskStatus.DONE,
    nowIso: "2026-01-01T00:00:00.000Z",
  });
  assert.strictEqual(leadDecision.status, TaskStatus.IN_REVIEW);
  assert.strictEqual(leadDecision.verified_by, null);
  assert.strictEqual(leadDecision.isGateIntercepted, true);
});

test("College gate allows Assigned Guide and HOD to sign off DONE with public.members.id TEXT", async () => {
  const db = makeMockDatabases({ "team-1": ["mem-guide-text-id"] });

  const guideDecision = await enforceCollegeTaskGate({
    databases: db,
    workspace: collegeWorkspace,
    profile: guideProfile,
    projectId: "proj-team-1",
    requestedStatus: TaskStatus.DONE,
    nowIso: "2026-01-01T00:00:00.000Z",
  });
  assert.strictEqual(guideDecision.status, TaskStatus.DONE);
  assert.strictEqual(guideDecision.verified_by, "mem-guide-text-id");
  assert.strictEqual(guideDecision.isGateIntercepted, false);

  const hodDecision = await enforceCollegeTaskGate({
    databases: db,
    workspace: collegeWorkspace,
    profile: hodProfile,
    projectId: "proj-other",
    requestedStatus: TaskStatus.DONE,
    nowIso: "2026-01-01T00:00:00.000Z",
  });
  assert.strictEqual(hodDecision.status, TaskStatus.DONE);
  assert.strictEqual(hodDecision.verified_by, "mem-hod-text-id");

  const unassignedGuideDecision = await enforceCollegeTaskGate({
    databases: makeMockDatabases({ "team-1": ["someone-else"] }),
    workspace: collegeWorkspace,
    profile: guideProfile,
    projectId: "proj-team-1",
    requestedStatus: TaskStatus.DONE,
  });
  assert.strictEqual(unassignedGuideDecision.status, TaskStatus.IN_REVIEW);
  assert.strictEqual(unassignedGuideDecision.isGateIntercepted, true);
});

test("Startup/Default workspace passes DONE without college verification intercept", async () => {
  const db = makeMockDatabases({});
  const decision = await enforceCollegeTaskGate({
    databases: db,
    workspace: startupWorkspace,
    profile: studentProfile,
    projectId: "proj-startup",
    requestedStatus: TaskStatus.DONE,
  });
  assert.strictEqual(decision.status, TaskStatus.DONE);
  assert.strictEqual(decision.isGateIntercepted, false);
  assert.strictEqual(await isAssignedGuideForProject(db, "ws-startup-1", null, "mem-1"), false);
});

test("queryKeys factory produces identical SSR/client bootstrap keys", () => {
  assert.deepStrictEqual(queryKeys.workspaces.bootstrap("ws-1"), [
    "workspace-bootstrap",
    "ws-1",
    "",
    "",
  ]);
  assert.deepStrictEqual(queryKeys.workspaces.bootstrap("ws-1", "proj-1", "role-1"), [
    "workspace-bootstrap",
    "ws-1",
    "proj-1",
    "role-1",
  ]);
});

test("All Hono workspace routes migrated off sessionMiddleware to withWorkspaceAuth where workspace-scoped", () => {
  const workspaceScopedRouteFiles = [
    "src/features/tasks/server/route.ts",
    "src/features/projects/server/route.ts",
    "src/features/sprints/server/route.ts",
    "src/features/roles/server/route.ts",
    "src/features/teams/server/route.ts",
    "src/features/access-requests/server/route.ts",
    "src/features/chat/server/route.ts",
    "src/features/college/server/route.ts",
    "src/features/members/server/route.ts",
  ];
  for (const relPath of workspaceScopedRouteFiles) {
    const content = fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
    assert.strictEqual(
      content.includes("sessionMiddleware"),
      false,
      `${relPath} should use withWorkspaceAuth instead of raw sessionMiddleware`
    );
  }
});
