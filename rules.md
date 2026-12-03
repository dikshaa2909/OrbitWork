# OrbitWork — Repository Architecture & Engineering Rules

## 1. System Identity & Dual-Engine Archetype
OrbitWork (`nextjs-jira-clone`) is a dual-engine Project Management System built on **Next.js 14.2.14 (App Router)**, **Hono RPC (^4.6.4)**, **Supabase SSR + PostgreSQL**, **TanStack Query v5**, **Zod**, **Tailwind CSS**, and **Radix UI**.

- **Workspace Archetype Switch (`public.workspaces.type`):**
  - `DEFAULT`: Corporate Agile Mode (Sprints, Backlog, Kanban, Story Points).
  - `COLLEGE`: Indian Academic Capstone Engineering Mode (HOD Oversight, Faculty Project Guides, Student Capstone Groups, Milestone Defenses, Task Verification Queues).
- **Never bleed modes:** Academic features (`/college`, Verification Queues, Milestone submissions) must never appear in `DEFAULT` workspaces. Corporate clutter (multi-project selectors, sprint creation) must be suppressed for `STUDENT` personas in `COLLEGE` workspaces.

---

## 2. Database & Foreign Key Invariants (CRITICAL)
All database mutations and queries must obey these exact PostgreSQL column types and foreign key relationships:

1. **Workspace Member ID (`public.members.id` — `TEXT`) vs. Auth User ID (`auth.users.id` — `UUID`):**
   - **NEVER** assign `user.id` (`UUID`) to workspace-scoped foreign keys.
   - Always resolve the workspace member record (`profile.id` / `member.id`, `TEXT`) first and assign it to:
     - `public.tasks.assigneeId`
     - `public.tasks.verified_by` (prevents PostgreSQL `23503` FK violation)
     - `public.academic_teams.lead_member_id`
     - `public.academic_team_members.member_id`
     - `public.team_guides.guide_member_id`
     - `public.submissions.submitted_by`
2. **Single Source of Truth for Team Lead:**
   - A capstone team has strictly **one** Team Lead at any time.
   - `public.academic_teams.lead_member_id` (`TEXT`) is the authoritative source of truth.
   - Always evaluate leadership using:
     ```ts
     const isOfficialLead = team.lead_member_id
       ? mId === team.lead_member_id
       : member.role === "LEAD";
     ```
   - When promoting a new Team Lead, update `academic_teams.lead_member_id` and synchronize `academic_team_members.role` (`LEAD` vs `MEMBER`) atomically so stale `(Lead)` badges never appear.
3. **Backing Jira Project Bridge:**
   - Every `academic_team` links to a backing `public.projects` record via `academic_teams.project_id` (`TEXT`). Group Kanban boards read/write `public.tasks` scoped to that `projectId`.

---

## 3. Security, RBAC & Two-Tier Verification Gate
1. **Deny-by-Default Permission Engine (`src/lib/permissions/engine.ts`):**
   - Every mutation must explicitly verify an active capability in the user's resolved role profile via `can(profile, "<capability>")`. Deny by default if no grant exists.
2. **Mandatory Student Task Gatekeeper (`src/features/tasks/server/route.ts`):**
   - Students cannot self-approve tasks into `DONE`.
   - Any `PATCH` transitioning `status` to `TaskStatus.DONE` must run:
     ```ts
     if (updates.status === TaskStatus.DONE) {
       const canVerify = can(profile, "college:tasks.verify") || isAssignedGuide;
       if (canVerify) {
         payload.status = TaskStatus.DONE;
         payload.verification_status = "APPROVED";
         payload.verified_at = new Date().toISOString();
         payload.verified_by = profile.id; // MUST be public.members.id (TEXT)
       } else {
         payload.status = TaskStatus.IN_REVIEW;
         payload.verification_status = "PENDING_GUIDE_REVIEW";
       }
     }
     ```
3. **Submission Workflow States:**
   - Task `verification_status`: `NOT_SUBMITTED` | `PENDING_GUIDE_REVIEW` | `CHANGES_REQUESTED` | `APPROVED`.
   - Milestone `submissions.status`: `DRAFT` | `SUBMITTED` | `CHANGES_REQUESTED` | `APPROVED` | `EVALUATED`.

---

## 4. Hono RPC & API Conventions
- **Feature-Sliced Routing:** Place all backend endpoints in `src/features/<domain>/server/route.ts` and mount them in `src/app/api/[[...route]]/route.ts`.
  - Domains: `auth`, `workspaces`, `college`, `tasks`, `members`, `chat`, `projects`, `sprints`, `roles`, `invite-links`, `notifications`.
- **Type-Safe Chaining:** Chain `.get()`, `.post()`, `.patch()`, `.delete()` directly on the `Hono` instance so `AppType` infers end-to-end types for `hc<AppType>` (`@/lib/rpc`). Never break method chaining into standalone `app.get(...)` statements.
- **Isomorphic Validation:** Validate all request params, queries, and JSON bodies with `@hono/zod-validator` (`zValidator`) using schemas exported from `src/features/<domain>/schemas.ts`.
- **Session Auth:** Use `@supabase/ssr` cookie validation middleware; never trust client-supplied `userId` or `memberId` headers for authorization.

---

## 5. Frontend, TanStack Query & UI Rules
1. **Synchronized Render Barriers (`src/components/navigation.tsx`):**
   - Never render fallback corporate cards or partial sidebars while workspace/persona queries are loading.
   - Gate layout rendering on `useGetWorkspace`, `useCurrentMember`, and `useCollegePersona` resolving concurrently; show a unified skeleton until all three settle.
2. **Zod Form Preprocessing (`src/features/tasks/schemas.ts`):**
   - Optional numeric fields (`storyPoints`, `estimatedHours`) and optional dates (`dueDate`) must use `z.preprocess()` to coerce empty strings (`""`) to `null` or `undefined` before validation.
3. **Radix UI Modal & Popover Safety:**
   - Any `Popover` or `DatePicker` (`src/components/date-picker.tsx`) rendered inside a Radix `Dialog` must set `modal={false}` on `<Popover>` to prevent focus-trapping and pointer-event deadlocks.
4. **Query Invalidation Hygiene:**
   - Mutations affecting tasks, verification queues, team rosters, or milestone grades must invalidate all dependent TanStack Query keys (`["tasks"]`, `["college-persona"]`, `["guided-teams"]`, `["batch-analytics"]`) in `onSuccess`.
5. **UI Craftsmanship:**
   - Maintain high-contrast, responsive, uncluttered interfaces. Scope student task creation modals strictly to their `academic_team` project and teammate roster.