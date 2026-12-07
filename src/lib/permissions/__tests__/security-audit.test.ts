import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

import { enforceCollegeTaskGate, isAssignedGuideForProject } from "@/features/tasks/server/college-gate";
import { TaskStatus } from "@/features/tasks/types";
import { Workspace } from "@/features/workspaces/types";
import { queryKeys } from "@/lib/query-keys";
import { HIERARCHY_LEVELS } from "@/lib/permissions/catalog";
import {
  assertCanAssignRole,
  isProfileOwner,
  type MemberPermissionProfile,
} from "@/lib/permissions/engine";
import {
  escapeCsvCell,
  httpUrlSchema,
  safeExternalUrl,
  safeRedirectPath,
  sanitizeHtml,
} from "@/lib/sanitize";
import {
  detectRasterImageFormat,
  optionalImageFieldSchema,
} from "@/lib/upload";
import {
  CollegeGuardError,
  assertAssignedGuide,
  assertBatchInWorkspace,
  assertTeamInWorkspace,
  assertTeamMemberOrGuide,
} from "@/features/college/server/services/auth-guards";
import { aggregateSubmissionEvaluations } from "@/features/college/server/services/milestone-evaluation.service";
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

test("Phase 1A invariants: no hardcoded JWT secret, no Math.random in invite generators, middleware & 014 migration exist", () => {
  const httpTest = fs.readFileSync(
    path.join(process.cwd(), "src/lib/permissions/__tests__/http-integration.test.ts"),
    "utf8"
  );
  assert.strictEqual(httpTest.includes("eyJhbGciOi"), false);

  for (const rel of [
    "src/lib/utils.ts",
    "src/lib/invite-code.ts",
    "src/features/invite-links/server/route.ts",
    "src/features/college/server/route.ts",
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.strictEqual(src.includes("Math.random"), false, `${rel} must not use Math.random`);
  }

  assert.strictEqual(
    fs.existsSync(path.join(process.cwd(), "src/middleware.ts")),
    true
  );
  const mig014 = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/014_security_rls_and_identity_hardening.sql"),
    "utf8"
  );
  assert.ok(mig014.includes("REVOKE ALL ON FUNCTION public.seed_workspace_roles(TEXT) FROM PUBLIC"));
  assert.ok(mig014.includes("ALTER FUNCTION public.handle_new_user() SET search_path = public"));
});

test("Phase 1B sanitization: HTML XSS, external URLs, redirects, CSV formula injection", () => {
  const dirty = '<p>Hello <img src=x onerror="alert(1)" /> <script>alert(1)</script><a href="javascript:alert(1)">bad</a><a href="https://example.com">ok</a></p>';
  const clean = sanitizeHtml(dirty);
  assert.strictEqual(clean.includes("<script"), false);
  assert.strictEqual(clean.includes("onerror"), false);
  assert.strictEqual(clean.includes("javascript:"), false);
  assert.ok(clean.includes("https://example.com"));

  assert.strictEqual(safeExternalUrl("javascript:alert(1)"), "#");
  assert.strictEqual(safeExternalUrl("data:text/html,<script>1</script>"), "#");
  assert.strictEqual(safeExternalUrl("https://github.com/org/repo"), "https://github.com/org/repo");

  assert.strictEqual(httpUrlSchema.safeParse("javascript:alert(1)").success, false);
  assert.strictEqual(httpUrlSchema.safeParse("https://docs.google.com/doc/1").success, true);

  assert.strictEqual(safeRedirectPath("//evil.com/phish"), "/");
  assert.strictEqual(safeRedirectPath("https://evil.com"), "/");
  assert.strictEqual(safeRedirectPath("/workspaces/ws-1?tab=tasks"), "/workspaces/ws-1?tab=tasks");

  assert.strictEqual(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.strictEqual(escapeCsvCell("+SUM(A1:A2)"), `"'` + `+SUM(A1:A2)"`);
  assert.strictEqual(escapeCsvCell("\t@evil"), `"'` + `\t@evil"`);
});

test("Phase 1B uploads & role hierarchy: reject SVG/oversized files and enforce strict role levels", () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.deepStrictEqual(detectRasterImageFormat(pngBytes), { ext: "png", mime: "image/png" });

  const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  assert.strictEqual(detectRasterImageFormat(svgBytes), null);

  const svgFile = new File([svgBytes], "xss.svg", { type: "image/svg+xml" });
  assert.strictEqual(optionalImageFieldSchema.safeParse(svgFile).success, false);

  const validPng = new File([pngBytes], "logo.png", { type: "image/png" });
  assert.strictEqual(optionalImageFieldSchema.safeParse(validPng).success, true);

  // Admin cannot assign Admin (level 10) or Owner (level 0)
  const adminProfile: MemberPermissionProfile = {
    id: "mem-admin",
    userId: "auth-admin-uuid",
    workspaceId: "ws-college-1",
    role: {
      name: "Admin",
      level: HIERARCHY_LEVELS.ADMIN,
      isSystem: true,
      permissions: ["members:edit_role"],
    },
  };
  assert.strictEqual(isProfileOwner(adminProfile, collegeWorkspace), false);
  assert.strictEqual(assertCanAssignRole(adminProfile, HIERARCHY_LEVELS.OWNER, collegeWorkspace).allowed, false);
  assert.strictEqual(assertCanAssignRole(adminProfile, HIERARCHY_LEVELS.ADMIN, collegeWorkspace).allowed, false);
  assert.strictEqual(assertCanAssignRole(adminProfile, HIERARCHY_LEVELS.PROJECT_MANAGER, collegeWorkspace).allowed, true);

  // Only true workspace.userId passes creator-owner check to assign level 0
  assert.strictEqual(isProfileOwner(hodProfile, collegeWorkspace), true);
  assert.strictEqual(assertCanAssignRole(hodProfile, HIERARCHY_LEVELS.OWNER, collegeWorkspace).allowed, false);

  const trueOwnerProfile: MemberPermissionProfile = {
    ...hodProfile,
    userId: collegeWorkspace.userId,
  };
  assert.strictEqual(assertCanAssignRole(trueOwnerProfile, HIERARCHY_LEVELS.OWNER, collegeWorkspace).allowed, true);
});

test("Phase 2 college guards & modularization: batch/team workspace scoping and evaluation deduplication", async () => {
  for (const rel of [
    "src/features/college/server/services/auth-guards.ts",
    "src/features/college/server/services/user-enrichment.service.ts",
    "src/features/college/server/services/milestone-evaluation.service.ts",
    "src/features/college/server/services/team-progress.service.ts",
    "src/features/college/server/routes/persona.route.ts",
    "src/features/college/server/routes/batches.route.ts",
    "src/features/college/server/routes/teams.route.ts",
    "src/features/college/server/routes/milestones.route.ts",
    "src/features/college/server/routes/submissions.route.ts",
    "src/features/college/server/routes/verification.route.ts",
  ]) {
    assert.strictEqual(fs.existsSync(path.join(process.cwd(), rel)), true, `Missing ${rel}`);
  }

  const hodOverviewSrc = fs.readFileSync(
    path.join(process.cwd(), "src/features/college/server/routes/batches.route.ts"),
    "utf8"
  );
  assert.strictEqual(hodOverviewSrc.includes("TEAM_GUIDES_ID, []"), false);
  assert.strictEqual(hodOverviewSrc.includes("ACADEMIC_TEAM_MEMBERS_ID, []"), false);

  const collegeEntrySrc = fs.readFileSync(
    path.join(process.cwd(), "src/features/college/server/route.ts"),
    "utf8"
  );
  assert.strictEqual(collegeEntrySrc.includes("submit-review"), false);
  assert.ok(collegeEntrySrc.includes("CollegeGuardError"));

  const guardDb = {
    async getDocument(_dbId: string, collectionId: string, docId: string) {
      if (collectionId === "batches" && docId === "batch-ws-1") {
        return { id: "batch-ws-1", workspace_id: "ws-college-1" };
      }
      if (collectionId === "batches" && docId === "batch-other") {
        return { id: "batch-other", workspace_id: "ws-other" };
      }
      if (collectionId === "academic_teams" && docId === "team-1") {
        return { id: "team-1", batch_id: "batch-ws-1", lead_member_id: "mem-lead" };
      }
      throw new Error("Not found");
    },
    async listDocuments(_dbId: string, collectionId: string, queries?: unknown[]) {
      const qStr = JSON.stringify(queries || []);
      if (collectionId === "team_guides") {
        if (qStr.includes("mem-guide")) {
          return { total: 1, documents: [{ id: "tg-1", team_id: "team-1", guide_member_id: "mem-guide" }] };
        }
        return { total: 0, documents: [] };
      }
      if (collectionId === "academic_team_members") {
        if (qStr.includes("mem-student")) {
          return { total: 1, documents: [{ id: "atm-1", team_id: "team-1", member_id: "mem-student" }] };
        }
        return { total: 0, documents: [] };
      }
      if (collectionId === "evaluations") {
        return {
          total: 2,
          documents: [
            {
              id: "ev-1",
              submission_id: "sub-1",
              evaluator_member_id: "mem-guide-1",
              rubric_criteria_id: "crit-1",
              score: 18,
              feedback: "Initial",
              created_at: "2026-01-01T00:00:00.000Z",
            },
            {
              id: "ev-2",
              submission_id: "sub-1",
              evaluator_member_id: "mem-guide-2",
              rubric_criteria_id: "crit-1",
              score: 22,
              feedback: "Updated",
              created_at: "2026-01-02T00:00:00.000Z",
            },
          ],
        };
      }
      return { total: 0, documents: [] };
    },
  } as unknown as Databases;

  const batch = await assertBatchInWorkspace(guardDb, "batch-ws-1", "ws-college-1");
  assert.strictEqual(batch.id, "batch-ws-1");

  await assert.rejects(
    () => assertBatchInWorkspace(guardDb, "batch-other", "ws-college-1"),
    (err: unknown) => err instanceof CollegeGuardError && err.status === 403
  );
  await assert.rejects(
    () => assertBatchInWorkspace(guardDb, "batch-missing", "ws-college-1"),
    (err: unknown) => err instanceof CollegeGuardError && err.status === 404
  );

  const teamCtx = await assertTeamInWorkspace(guardDb, "team-1", "ws-college-1");
  assert.strictEqual(teamCtx.team.id, "team-1");

  await assertAssignedGuide(guardDb, "team-1", "mem-guide", false);
  await assert.rejects(
    () => assertAssignedGuide(guardDb, "team-1", "mem-student", false),
    (err: unknown) => err instanceof CollegeGuardError && err.status === 403
  );

  await assertTeamMemberOrGuide(guardDb, "team-1", "mem-student", false);
  await assert.rejects(
    () => assertTeamMemberOrGuide(guardDb, "team-1", "mem-stranger", false),
    (err: unknown) => err instanceof CollegeGuardError && err.status === 403
  );

  // Deduplicates duplicate criterion evaluations instead of double-counting (22, not 40)
  const agg = await aggregateSubmissionEvaluations(guardDb, ["sub-1"]);
  assert.strictEqual(agg.get("sub-1")?.totalScore, 22);
});

test("Phase 3 invariants: dead files removed, Supabase consolidated, and shared client helpers exist", () => {
  const removedPaths = [
    "utils",
    "src/utils",
    "src/lib/appwrite.ts",
    "src/features/college/components/rubric-grading-dialog.tsx",
    "src/features/college/api/use-get-milestones.ts",
    "src/components/ui/chart.tsx",
    "src/features/tasks/api/use-create-label.ts",
    "src/features/tasks/api/use-get-labels.ts",
    "src/features/notifications/types.ts",
    "src/features/tasks/components/create-task-form.tsx",
    "src/features/tasks/components/edit-task-form.tsx",
  ];
  for (const rel of removedPaths) {
    assert.strictEqual(
      fs.existsSync(path.join(process.cwd(), rel)),
      false,
      `${rel} should be removed during Phase 3 cleanup`
    );
  }

  const requiredPaths = [
    "src/lib/api-client.ts",
    "src/lib/supabase/index.ts",
    "src/lib/supabase/client.ts",
    "src/lib/supabase/server.ts",
    "src/lib/supabase/middleware.ts",
    "src/components/image-upload-field.tsx",
    "src/components/form-dialog.tsx",
    "src/components/editor/dynamic-rich-text-editor.tsx",
    "src/features/tasks/components/task-form.tsx",
    "src/features/tasks/components/task-badges.tsx",
  ];
  for (const rel of requiredPaths) {
    assert.strictEqual(
      fs.existsSync(path.join(process.cwd(), rel)),
      true,
      `${rel} must exist`
    );
  }

  const guardedActionSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/guarded-action.tsx"),
    "utf8"
  );
  assert.strictEqual(guardedActionSrc.includes("pointer-events-none"), true);
  assert.strictEqual(guardedActionSrc.includes("if (isLoading) return <>{children}</>"), false);

  const ctxHookSrc = fs.readFileSync(
    path.join(process.cwd(), "src/hooks/use-workspace-context.ts"),
    "utf8"
  );
  assert.strictEqual(ctxHookSrc.includes("isCollegeMode"), true);
  assert.strictEqual(ctxHookSrc.includes("isFacultyGuide"), true);
  assert.strictEqual(ctxHookSrc.includes("isOfficialLead"), true);
  assert.strictEqual(ctxHookSrc.includes("isPlaceholderData"), true);
});
