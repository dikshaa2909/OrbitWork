-- ==============================================================================
-- MIGRATION 014: Security, RLS, RPC & Identity Hardening
-- ==============================================================================
-- 1. Revoke PUBLIC/anon EXECUTE on all SECURITY DEFINER functions; drop unsafe/dead RPCs.
-- 2. Pin SET search_path on handle_new_user() and all SECURITY DEFINER helpers/RPCs.
-- 3. Derive caller strictly from auth.uid() in accept_workspace_invite_code and
--    get_batch_groups_progress; fix channel_members.member_id to store auth.uid()::text.
-- 4. Lock down public.members INSERT/UPDATE to prevent self-insert or ADMIN->OWNER escalation.
-- 5. Replace USING (true) policies on academic_team_members, team_guides, rubrics,
--    rubric_criteria, and submissions with TO authenticated workspace-scoped policies.
-- 6. Fix channel_members_select self-reference bug and reactions_insert check.
-- 7. Replace permissive 001 is_workspace_member() write policies with RBAC checks.
-- 8. Tighten permission_audit, invite_links, and access_requests policies.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Pin search_path on handle_new_user() & seed triggers
-- ------------------------------------------------------------------------------
ALTER FUNCTION public.handle_new_user() SET search_path = public;
ALTER FUNCTION public.handle_new_workspace_seed() SET search_path = public;
ALTER FUNCTION public.seed_workspace_roles(TEXT) SET search_path = public;

-- Restrict seed_workspace_roles strictly to service_role (triggers still execute it)
REVOKE ALL ON FUNCTION public.seed_workspace_roles(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_workspace_roles(TEXT) TO service_role;

-- Drop unused / unsafe RPCs superseded by server-verified TypeScript services
REVOKE ALL ON FUNCTION public.promote_team_lead(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
DROP FUNCTION IF EXISTS public.promote_team_lead(UUID, TEXT, TEXT);

REVOKE ALL ON FUNCTION public.consume_invite_link_use(TEXT) FROM PUBLIC, anon, authenticated;
DROP FUNCTION IF EXISTS public.consume_invite_link_use(TEXT);

-- Lock down existing helper functions against anon/PUBLIC calls
REVOKE ALL ON FUNCTION public.is_workspace_member(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_workspace_member(TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_workspace_admin_or_owner(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_workspace_admin_or_owner(TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.has_permission(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_permission(TEXT, TEXT, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. Harden has_member_permission() against cross-workspace probing
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_member_permission(
  p_member_id      TEXT,
  p_permission_key TEXT,
  p_project_id     TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_caller_user_id      TEXT := (SELECT auth.uid()::text);
  v_jwt_role            TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_user);
  v_workspace_id        TEXT;
  v_role_id             TEXT;
  v_role_level          INTEGER;
  v_is_system           BOOLEAN;
  v_member_user_id      TEXT;
  v_workspace_owner_id  TEXT;
  v_eff_role            TEXT;
  v_has                 BOOLEAN := FALSE;
BEGIN
  SELECT m."workspaceId", m."roleId", r.level, COALESCE(r."isSystem", false), m."userId", w."userId"
  INTO   v_workspace_id, v_role_id, v_role_level, v_is_system, v_member_user_id, v_workspace_owner_id
  FROM   public.members m
  JOIN   public.workspaces w ON w.id = m."workspaceId"
  LEFT JOIN public.roles r ON r.id = m."roleId"
  WHERE  m.id = p_member_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  -- Prevent cross-workspace permission oracle: non-service callers must belong to the target workspace
  IF v_jwt_role <> 'service_role' THEN
    IF v_caller_user_id IS NULL THEN
      RETURN FALSE;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.members caller
      WHERE caller."workspaceId" = v_workspace_id
        AND caller."userId" = v_caller_user_id
    ) THEN
      RETURN FALSE;
    END IF;
  END IF;

  IF (v_member_user_id = v_workspace_owner_id) OR (v_is_system = TRUE AND v_role_level = 0) THEN
    RETURN TRUE;
  END IF;

  v_eff_role := v_role_id;
  IF p_project_id IS NOT NULL THEN
    SELECT pm."roleId" INTO v_eff_role
    FROM   public.project_members pm
    WHERE  pm."memberId" = p_member_id AND pm."projectId" = p_project_id AND pm."roleId" IS NOT NULL
    LIMIT  1;
    IF NOT FOUND THEN v_eff_role := v_role_id; END IF;
  END IF;

  IF v_eff_role IS NOT NULL THEN
    SELECT EXISTS(
      SELECT 1 FROM public.role_permissions rp
      WHERE rp."roleId" = v_eff_role AND rp."permissionKey" = p_permission_key AND rp.allowed = TRUE
    ) INTO v_has;
    IF v_has THEN RETURN TRUE; END IF;
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.permission_grants pg
    WHERE  pg."memberId" = p_member_id
      AND  pg."permissionKey" = p_permission_key
      AND  pg.revoked = FALSE
      AND  (pg."expiresAt" IS NULL OR pg."expiresAt" > now())
      AND  (pg."usesRemaining" IS NULL OR pg."usesRemaining" > 0)
      AND  (pg."resourceId" IS NULL OR pg."resourceId" = p_project_id)
  ) INTO v_has;

  RETURN v_has;
END $$;

REVOKE ALL ON FUNCTION public.has_member_permission(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_member_permission(TEXT, TEXT, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. Harden accept_workspace_invite_code(): enforce auth.uid() & fix identities
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_workspace_invite_code(
  p_code TEXT,
  p_user_id TEXT DEFAULT NULL
)
RETURNS TABLE (
  success BOOLEAN,
  workspace_id TEXT,
  member_id TEXT,
  target_role TEXT,
  academic_team_id UUID,
  error_message TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_user);
  v_caller_uid TEXT := (SELECT auth.uid()::text);
  v_effective_user_id TEXT;
  v_link RECORD;
  v_member_id TEXT;
  v_assigned_role TEXT := 'MEMBER';
  v_assigned_role_id TEXT := NULL;
  v_team_role TEXT := 'MEMBER';
BEGIN
  IF v_jwt_role = 'service_role' THEN
    v_effective_user_id := NULLIF(TRIM(p_user_id), '');
  ELSE
    IF v_caller_uid IS NULL THEN
      RETURN QUERY SELECT FALSE, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::UUID, 'Unauthorized'::TEXT;
      RETURN;
    END IF;
    IF p_user_id IS NOT NULL AND NULLIF(TRIM(p_user_id), '') IS NOT NULL AND p_user_id <> v_caller_uid THEN
      RETURN QUERY SELECT FALSE, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::UUID, 'Forbidden: cannot redeem invite for another user'::TEXT;
      RETURN;
    END IF;
    v_effective_user_id := v_caller_uid;
  END IF;

  IF v_effective_user_id IS NULL THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::UUID, 'Missing user identity'::TEXT;
    RETURN;
  END IF;

  p_code := trim(upper(p_code));

  SELECT * INTO v_link
  FROM public.invite_links
  WHERE code = p_code
    AND revoked = FALSE
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::UUID, 'Invalid or revoked invite code'::TEXT;
    RETURN;
  END IF;

  IF v_link."expiresAt" IS NOT NULL AND v_link."expiresAt" < now() THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::UUID, 'Invite code has expired'::TEXT;
    RETURN;
  END IF;

  IF v_link."maxUses" IS NOT NULL AND v_link.uses >= v_link."maxUses" THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::UUID, 'Invite code has reached maximum uses'::TEXT;
    RETURN;
  END IF;

  -- Align role lookup with catalog hierarchy levels (PM=20, TEAM_LEAD=25, MEMBER=30)
  IF v_link.target_role = 'FACULTY_GUIDE' THEN
    SELECT id INTO v_assigned_role_id
    FROM public.roles
    WHERE "workspaceId" = v_link."workspaceId"
      AND (name ILIKE '%Project Manager%' OR name ILIKE '%Faculty%' OR level = 20)
    LIMIT 1;
    v_assigned_role := 'PROJECT_MANAGER';
  ELSIF v_link.target_role = 'STUDENT_LEAD' THEN
    SELECT id INTO v_assigned_role_id
    FROM public.roles
    WHERE "workspaceId" = v_link."workspaceId"
      AND (name ILIKE '%Team Lead%' OR name ILIKE '%Lead%' OR level = 25)
    LIMIT 1;
    v_assigned_role := 'MEMBER';
    v_team_role := 'LEAD';
  ELSIF v_link.target_role = 'STUDENT' THEN
    SELECT id INTO v_assigned_role_id
    FROM public.roles
    WHERE "workspaceId" = v_link."workspaceId"
      AND (name ILIKE '%Member%' OR level = 30)
    LIMIT 1;
    v_assigned_role := 'MEMBER';
    v_team_role := 'MEMBER';
  ELSIF v_link.target_role = 'ADMIN' THEN
    v_assigned_role := 'ADMIN';
    v_assigned_role_id := v_link."roleId";
  ELSIF v_link."roleId" IS NOT NULL THEN
    v_assigned_role_id := v_link."roleId";
  END IF;

  SELECT id INTO v_member_id
  FROM public.members
  WHERE "workspaceId" = v_link."workspaceId"
    AND "userId" = v_effective_user_id
  LIMIT 1;

  IF v_member_id IS NULL THEN
    INSERT INTO public.members (
      "workspaceId",
      "userId",
      role,
      "roleId",
      created_at,
      updated_at
    ) VALUES (
      v_link."workspaceId",
      v_effective_user_id,
      v_assigned_role,
      v_assigned_role_id,
      timezone('utc', now()),
      timezone('utc', now())
    )
    RETURNING id INTO v_member_id;
  ELSE
    IF v_assigned_role_id IS NOT NULL THEN
      UPDATE public.members
      SET "roleId" = COALESCE("roleId", v_assigned_role_id),
          updated_at = timezone('utc', now())
      WHERE id = v_member_id;
    END IF;
  END IF;

  IF v_link.academic_team_id IS NOT NULL THEN
    IF v_team_role = 'LEAD' THEN
      UPDATE public.academic_team_members
      SET role = 'MEMBER'
      WHERE team_id = v_link.academic_team_id
        AND role = 'LEAD'
        AND member_id <> v_member_id;
    END IF;

    INSERT INTO public.academic_team_members (
      team_id,
      member_id,
      role,
      joined_at
    ) VALUES (
      v_link.academic_team_id,
      v_member_id,
      v_team_role,
      timezone('utc', now())
    )
    ON CONFLICT (team_id, member_id) DO UPDATE
    SET role = CASE
      WHEN v_team_role = 'LEAD' THEN 'LEAD'
      ELSE public.academic_team_members.role
    END;

    IF v_team_role = 'LEAD' THEN
      UPDATE public.academic_teams
      SET lead_member_id = v_member_id,
          updated_at = timezone('utc', now())
      WHERE id = v_link.academic_team_id;
    END IF;

    -- channel_members.member_id intentionally stores auth.users.id (v_effective_user_id) for 005 RLS parity
    INSERT INTO public.channel_members (
      channel_id,
      member_id,
      role,
      joined_at
    )
    SELECT
      c.id,
      v_effective_user_id,
      CASE WHEN v_team_role = 'LEAD' THEN 'MODERATOR' ELSE 'MEMBER' END,
      timezone('utc', now())
    FROM public.channels c
    WHERE c.team_id = v_link.academic_team_id
      AND NOT EXISTS (
        SELECT 1 FROM public.channel_members cm
        WHERE cm.channel_id = c.id AND cm.member_id = v_effective_user_id
      );
  END IF;

  UPDATE public.invite_links
  SET uses = uses + 1
  WHERE id = v_link.id;

  RETURN QUERY SELECT
    TRUE,
    v_link."workspaceId",
    v_member_id,
    v_link.target_role,
    v_link.academic_team_id,
    NULL::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_workspace_invite_code(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_workspace_invite_code(TEXT, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. Harden get_batch_groups_progress(): require workspace HOD/Guide authorization
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_batch_groups_progress(p_batch_id UUID)
RETURNS TABLE (
  team_id UUID,
  team_code TEXT,
  project_title TEXT,
  project_id TEXT,
  lead_name TEXT,
  lead_member_id TEXT,
  guide_name TEXT,
  guide_id TEXT,
  total_tasks BIGINT,
  completed_tasks BIGINT,
  pending_review_tasks BIGINT,
  progress_percentage NUMERIC,
  latest_activity_timestamp TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_user);
  v_caller_uid TEXT := (SELECT auth.uid()::text);
  v_workspace_id TEXT;
  v_caller_member_id TEXT;
  v_is_hod BOOLEAN := FALSE;
BEGIN
  SELECT b.workspace_id INTO v_workspace_id
  FROM public.batches b
  WHERE b.id = p_batch_id
  LIMIT 1;

  IF v_workspace_id IS NULL THEN
    RETURN;
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF v_caller_uid IS NULL THEN
      RAISE EXCEPTION 'Unauthorized';
    END IF;

    SELECT m.id,
           (
             m.role IN ('OWNER', 'ADMIN')
             OR EXISTS (
               SELECT 1 FROM public.workspaces w
               WHERE w.id = v_workspace_id AND w."userId" = v_caller_uid
             )
             OR public.has_member_permission(m.id, 'college:batches.manage')
           )
    INTO v_caller_member_id, v_is_hod
    FROM public.members m
    WHERE m."workspaceId" = v_workspace_id
      AND m."userId" = v_caller_uid
    LIMIT 1;

    IF v_caller_member_id IS NULL THEN
      RAISE EXCEPTION 'Forbidden';
    END IF;
  ELSE
    v_is_hod := TRUE;
  END IF;

  RETURN QUERY
  SELECT
    at.id AS team_id,
    at.team_code,
    at.title AS project_title,
    at.project_id,
    COALESCE(lead_u.raw_user_meta_data->>'name', lead_u.email, 'Lead') AS lead_name,
    at.lead_member_id,
    COALESCE(guide_u.raw_user_meta_data->>'name', guide_u.email, 'Not Assigned') AS guide_name,
    tg.guide_member_id AS guide_id,
    COUNT(t.id)::BIGINT AS total_tasks,
    COUNT(CASE WHEN t.status = 'DONE' OR t.verification_status = 'APPROVED' THEN 1 END)::BIGINT AS completed_tasks,
    COUNT(CASE WHEN t.verification_status = 'PENDING_GUIDE_REVIEW' OR t.status = 'IN_REVIEW' THEN 1 END)::BIGINT AS pending_review_tasks,
    ROUND(
      COALESCE(
        (COUNT(CASE WHEN t.status = 'DONE' OR t.verification_status = 'APPROVED' THEN 1 END)::numeric / NULLIF(COUNT(t.id), 0)) * 100,
        0
      ),
      1
    ) AS progress_percentage,
    MAX(COALESCE(t.updated_at, at.updated_at)) AS latest_activity_timestamp
  FROM public.academic_teams at
  LEFT JOIN public.members lead_m ON (lead_m.id = at.lead_member_id OR lead_m."userId" = at.lead_member_id)
  LEFT JOIN auth.users lead_u ON (lead_u.id::text = lead_m."userId" OR lead_u.id::text = at.lead_member_id)
  LEFT JOIN public.team_guides tg ON tg.team_id = at.id
  LEFT JOIN public.members guide_m ON (guide_m.id = tg.guide_member_id OR guide_m."userId" = tg.guide_member_id)
  LEFT JOIN auth.users guide_u ON (guide_u.id::text = guide_m."userId" OR guide_u.id::text = tg.guide_member_id)
  LEFT JOIN public.tasks t ON t."projectId" = at.project_id
  WHERE at.batch_id = p_batch_id
    AND (
      v_is_hod
      OR tg.guide_member_id IN (v_caller_member_id, v_caller_uid)
    )
  GROUP BY
    at.id,
    at.team_code,
    at.title,
    at.project_id,
    lead_u.raw_user_meta_data,
    lead_u.email,
    at.lead_member_id,
    guide_u.raw_user_meta_data,
    guide_u.email,
    tg.guide_member_id
  ORDER BY at.team_code ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_batch_groups_progress(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_batch_groups_progress(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. Lock down public.members INSERT & UPDATE RLS policies
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Admins or owners can insert members" ON public.members;
CREATE POLICY "Admins or owners can insert members"
  ON public.members FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      public.is_workspace_admin_or_owner("workspaceId")
      OR public.has_permission("workspaceId", 'members:invite')
    )
    AND (
      role <> 'OWNER'
      OR EXISTS (
        SELECT 1 FROM public.workspaces w
        WHERE w.id = "workspaceId" AND w."userId" = (SELECT auth.uid()::text)
      )
    )
    AND (
      "roleId" IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM public.roles r
        WHERE r.id = "roleId" AND r.level = 0
      )
      OR EXISTS (
        SELECT 1 FROM public.workspaces w
        WHERE w.id = "workspaceId" AND w."userId" = (SELECT auth.uid()::text)
      )
    )
  );

DROP POLICY IF EXISTS "Admins or owners can update members" ON public.members;
CREATE POLICY "Admins or owners can update members"
  ON public.members FOR UPDATE
  TO authenticated
  USING (
    public.is_workspace_admin_or_owner("workspaceId")
    OR public.has_permission("workspaceId", 'members:roles.assign')
  )
  WITH CHECK (
    (
      public.is_workspace_admin_or_owner("workspaceId")
      OR public.has_permission("workspaceId", 'members:roles.assign')
    )
    AND (
      role <> 'OWNER'
      OR EXISTS (
        SELECT 1 FROM public.workspaces w
        WHERE w.id = "workspaceId" AND w."userId" = (SELECT auth.uid()::text)
      )
    )
    AND (
      "roleId" IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM public.roles r
        WHERE r.id = "roleId" AND r.level = 0
      )
      OR EXISTS (
        SELECT 1 FROM public.workspaces w
        WHERE w.id = "workspaceId" AND w."userId" = (SELECT auth.uid()::text)
      )
    )
  );

-- ------------------------------------------------------------------------------
-- 6. Replace USING (true) policies on College tables with TO authenticated
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS academic_team_members_select ON public.academic_team_members;
CREATE POLICY academic_team_members_select
  ON public.academic_team_members FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.academic_teams at
      JOIN public.batches b ON b.id = at.batch_id
      JOIN public.members m ON m."workspaceId" = b.workspace_id
      WHERE at.id = public.academic_team_members.team_id
        AND m."userId" = (SELECT auth.uid()::text)
    )
  );

DROP POLICY IF EXISTS team_guides_select ON public.team_guides;
CREATE POLICY team_guides_select
  ON public.team_guides FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.academic_teams at
      JOIN public.batches b ON b.id = at.batch_id
      JOIN public.members m ON m."workspaceId" = b.workspace_id
      WHERE at.id = public.team_guides.team_id
        AND m."userId" = (SELECT auth.uid()::text)
    )
  );

DROP POLICY IF EXISTS rubrics_select ON public.rubrics;
CREATE POLICY rubrics_select
  ON public.rubrics FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.milestones ms
      JOIN public.batches b ON b.id = ms.batch_id
      JOIN public.members m ON m."workspaceId" = b.workspace_id
      WHERE ms.id = public.rubrics.milestone_id
        AND m."userId" = (SELECT auth.uid()::text)
    )
  );

DROP POLICY IF EXISTS rubric_criteria_select ON public.rubric_criteria;
CREATE POLICY rubric_criteria_select
  ON public.rubric_criteria FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.rubrics r
      JOIN public.milestones ms ON ms.id = r.milestone_id
      JOIN public.batches b ON b.id = ms.batch_id
      JOIN public.members m ON m."workspaceId" = b.workspace_id
      WHERE r.id = public.rubric_criteria.rubric_id
        AND m."userId" = (SELECT auth.uid()::text)
    )
  );

-- Drop global USING (true) policy added by 013 and enforce workspace + team/guide/HOD scoping
DROP POLICY IF EXISTS "Everyone in batch can view submissions" ON public.submissions;
DROP POLICY IF EXISTS submissions_select ON public.submissions;
CREATE POLICY submissions_select
  ON public.submissions FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.academic_team_members atm
      JOIN public.members m ON m.id = atm.member_id OR m."userId" = atm.member_id
      WHERE atm.team_id = public.submissions.team_id
        AND m."userId" = (SELECT auth.uid()::text)
    )
    OR EXISTS (
      SELECT 1 FROM public.team_guides tg
      JOIN public.members m ON m.id = tg.guide_member_id OR m."userId" = tg.guide_member_id
      WHERE tg.team_id = public.submissions.team_id
        AND m."userId" = (SELECT auth.uid()::text)
    )
    OR EXISTS (
      SELECT 1 FROM public.academic_teams at
      JOIN public.batches b ON b.id = at.batch_id
      JOIN public.members m ON m."workspaceId" = b.workspace_id
      WHERE at.id = public.submissions.team_id
        AND m."userId" = (SELECT auth.uid()::text)
        AND (m.role IN ('ADMIN', 'OWNER') OR public.has_member_permission(m.id, 'college:batches.manage'))
    )
  );

DROP POLICY IF EXISTS "Team members can insert submissions" ON public.submissions;
DROP POLICY IF EXISTS submissions_insert ON public.submissions;
CREATE POLICY submissions_insert
  ON public.submissions FOR INSERT
  TO authenticated
  WITH CHECK (
    submitted_by = (SELECT auth.uid()::text)
    AND EXISTS (
      SELECT 1 FROM public.academic_team_members atm
      JOIN public.members m ON m.id = atm.member_id OR m."userId" = atm.member_id
      WHERE atm.team_id = public.submissions.team_id
        AND m."userId" = (SELECT auth.uid()::text)
    )
  );

-- ------------------------------------------------------------------------------
-- 7. Fix 005 chat channel_members_select self-reference & reactions_insert
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_channel_member(p_channel_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.channel_members cm
    WHERE cm.channel_id = p_channel_id
      AND cm.member_id = (SELECT auth.uid()::text)
  );
$$;

REVOKE ALL ON FUNCTION public.is_channel_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_channel_member(UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS channel_members_select ON public.channel_members;
CREATE POLICY channel_members_select
  ON public.channel_members FOR SELECT
  TO authenticated
  USING (
    member_id = (SELECT auth.uid()::text)
    OR public.is_channel_member(channel_id)
  );

DROP POLICY IF EXISTS reactions_insert ON public.message_reactions;
CREATE POLICY reactions_insert
  ON public.message_reactions FOR INSERT
  TO authenticated
  WITH CHECK (
    member_id = (SELECT auth.uid()::text)
    AND EXISTS (
      SELECT 1 FROM public.messages msg
      JOIN public.channels ch ON ch.id = msg.channel_id
      WHERE msg.id = public.message_reactions.message_id
        AND (
          public.is_channel_member(ch.id)
          OR (
            ch.type = 'WORKSPACE'
            AND public.is_workspace_member(ch.workspace_id)
          )
        )
    )
  );

-- ------------------------------------------------------------------------------
-- 8. Replace loose 001 core table policies with RBAC-aware policies
-- ------------------------------------------------------------------------------
-- Projects
DROP POLICY IF EXISTS "Members can create projects in workspace" ON public.projects;
CREATE POLICY "Members can create projects in workspace"
  ON public.projects FOR INSERT
  TO authenticated
  WITH CHECK (public.has_permission("workspaceId", 'projects:create'));

DROP POLICY IF EXISTS "Members can update projects in workspace" ON public.projects;
CREATE POLICY "Members can update projects in workspace"
  ON public.projects FOR UPDATE
  TO authenticated
  USING (public.has_permission("workspaceId", 'projects:edit', id))
  WITH CHECK (public.has_permission("workspaceId", 'projects:edit', id));

DROP POLICY IF EXISTS "Admins or owners can delete projects" ON public.projects;
CREATE POLICY "Admins or owners can delete projects"
  ON public.projects FOR DELETE
  TO authenticated
  USING (public.has_permission("workspaceId", 'projects:delete', id));

-- Tasks
DROP POLICY IF EXISTS "Members can view tasks in workspace" ON public.tasks;
CREATE POLICY "Members can view tasks in workspace"
  ON public.tasks FOR SELECT
  TO authenticated
  USING (
    public.has_permission("workspaceId", 'tasks:view.all', "projectId")
    OR EXISTS (
      SELECT 1 FROM public.members m
      WHERE m."workspaceId" = public.tasks."workspaceId"
        AND m."userId" = (SELECT auth.uid()::text)
        AND (m.id = public.tasks."assigneeId" OR m.id = public.tasks."reporterId")
    )
  );

DROP POLICY IF EXISTS "Members can insert tasks in workspace" ON public.tasks;
CREATE POLICY "Members can insert tasks in workspace"
  ON public.tasks FOR INSERT
  TO authenticated
  WITH CHECK (public.has_permission("workspaceId", 'tasks:create', "projectId"));

DROP POLICY IF EXISTS "Members can update tasks in workspace" ON public.tasks;
CREATE POLICY "Members can update tasks in workspace"
  ON public.tasks FOR UPDATE
  TO authenticated
  USING (
    public.has_permission("workspaceId", 'tasks:edit.any', "projectId")
    OR (
      (public.has_permission("workspaceId", 'tasks:edit.own', "projectId") OR public.has_permission("workspaceId", 'tasks:transition', "projectId"))
      AND EXISTS (
        SELECT 1 FROM public.members m
        WHERE m."workspaceId" = public.tasks."workspaceId"
          AND m."userId" = (SELECT auth.uid()::text)
          AND (m.id = public.tasks."assigneeId" OR m.id = public.tasks."reporterId")
      )
    )
  );

DROP POLICY IF EXISTS "Members can delete tasks in workspace" ON public.tasks;
CREATE POLICY "Members can delete tasks in workspace"
  ON public.tasks FOR DELETE
  TO authenticated
  USING (
    public.has_permission("workspaceId", 'tasks:delete.any', "projectId")
    OR (
      public.has_permission("workspaceId", 'tasks:delete.own', "projectId")
      AND EXISTS (
        SELECT 1 FROM public.members m
        WHERE m."workspaceId" = public.tasks."workspaceId"
          AND m."userId" = (SELECT auth.uid()::text)
          AND m.id = public.tasks."reporterId"
      )
    )
  );

-- Sprints
DROP POLICY IF EXISTS "Members can manage sprints in workspace" ON public.sprints;
CREATE POLICY "Members can manage sprints in workspace"
  ON public.sprints FOR ALL
  TO authenticated
  USING (
    public.has_permission("workspaceId", 'sprints:manage', "projectId")
  )
  WITH CHECK (
    public.has_permission("workspaceId", 'sprints:manage', "projectId")
  );

-- Labels & Task Labels
DROP POLICY IF EXISTS "Members can manage labels" ON public.labels;
CREATE POLICY "Members can manage labels"
  ON public.labels FOR ALL
  TO authenticated
  USING (public.has_permission("workspaceId", 'tasks:edit.any'))
  WITH CHECK (public.has_permission("workspaceId", 'tasks:edit.any'));

DROP POLICY IF EXISTS "Members can manage task labels" ON public.task_labels;
CREATE POLICY "Members can manage task labels"
  ON public.task_labels FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = public.task_labels."taskId"
        AND public.has_permission(t."workspaceId", 'tasks:edit.any', t."projectId")
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = public.task_labels."taskId"
        AND public.has_permission(t."workspaceId", 'tasks:edit.any', t."projectId")
    )
  );

-- Comments
DROP POLICY IF EXISTS "Members can create comments" ON public.comments;
CREATE POLICY "Members can create comments"
  ON public.comments FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tasks t
      JOIN public.members m ON m."workspaceId" = t."workspaceId"
      WHERE t.id = public.comments."taskId"
        AND m.id = public.comments."authorId"
        AND m."userId" = (SELECT auth.uid()::text)
        AND (
          public.has_member_permission(m.id, 'comments:create', t."projectId")
          OR public.has_member_permission(m.id, 'tasks:comments.create', t."projectId")
          OR EXISTS (
            SELECT 1 FROM public.academic_teams at
            LEFT JOIN public.team_guides tg ON tg.team_id = at.id
            LEFT JOIN public.academic_team_members atm ON atm.team_id = at.id
            WHERE at.project_id = t."projectId"
              AND (tg.guide_member_id IN (m.id, m."userId") OR atm.member_id IN (m.id, m."userId"))
          )
        )
    )
  );

-- Task Attachments & Task Links
DROP POLICY IF EXISTS "Members can upload attachments" ON public.task_attachments;
CREATE POLICY "Members can upload attachments"
  ON public.task_attachments FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tasks t
      JOIN public.members m ON m."workspaceId" = t."workspaceId"
      WHERE t.id = public.task_attachments."taskId"
        AND m.id = public.task_attachments."uploaderId"
        AND m."userId" = (SELECT auth.uid()::text)
        AND public.has_member_permission(m.id, 'tasks:edit.any', t."projectId")
    )
  );

DROP POLICY IF EXISTS "Members can manage task links" ON public.task_links;
CREATE POLICY "Members can manage task links"
  ON public.task_links FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = public.task_links."sourceTaskId"
        AND public.has_permission(t."workspaceId", 'tasks:edit.any', t."projectId")
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = public.task_links."sourceTaskId"
        AND public.has_permission(t."workspaceId", 'tasks:edit.any', t."projectId")
    )
  );

-- ------------------------------------------------------------------------------
-- 9. Tighten permission_audit, invite_links, and access_requests policies
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Admins can insert audit logs" ON public.permission_audit;
CREATE POLICY "Admins can insert audit logs"
  ON public.permission_audit FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m."workspaceId" = public.permission_audit."workspaceId"
        AND m.id = public.permission_audit."actorMemberId"
        AND m."userId" = (SELECT auth.uid()::text)
        AND (
          public.is_workspace_admin_or_owner(public.permission_audit."workspaceId")
          OR public.has_member_permission(m.id, 'roles:manage')
          OR public.has_member_permission(m.id, 'members:roles.assign')
        )
    )
  );

DROP POLICY IF EXISTS "Members can view invite links" ON public.invite_links;
DROP POLICY IF EXISTS "Admins can manage invite links" ON public.invite_links;
CREATE POLICY "Admins can manage invite links"
  ON public.invite_links FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m."workspaceId" = public.invite_links."workspaceId"
        AND m."userId" = (SELECT auth.uid()::text)
        AND public.has_member_permission(m.id, 'invites:manage')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m."workspaceId" = public.invite_links."workspaceId"
        AND m."userId" = (SELECT auth.uid()::text)
        AND public.has_member_permission(m.id, 'invites:manage')
    )
  );

DROP POLICY IF EXISTS "Requesters can cancel" ON public.access_requests;
CREATE POLICY "Requesters can cancel"
  ON public.access_requests FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m.id = public.access_requests."requesterId"
        AND m."userId" = (SELECT auth.uid()::text)
    )
    AND status = 'PENDING'
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.members m
      WHERE m.id = public.access_requests."requesterId"
        AND m."userId" = (SELECT auth.uid()::text)
    )
    AND status = 'CANCELLED'
  );
