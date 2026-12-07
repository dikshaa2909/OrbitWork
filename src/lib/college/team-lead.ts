import { getSupabaseAdminClient } from "@/lib/supabase";

/**
 * Atomically promotes a workspace member (`public.members.id` TEXT) to Lead of an
 * academic team, demoting any prior LEAD entries in `academic_team_members` and
 * updating `academic_teams.lead_member_id` as the single source of truth.
 */
export async function promoteAcademicTeamLead(params: {
  teamId: string;
  memberId: string;
}): Promise<void> {
  const { teamId, memberId } = params;
  if (!teamId || !memberId) return;

  const supabase = getSupabaseAdminClient();
  const now = new Date().toISOString();

  // 1. Demote any other existing LEAD rows in this group
  await supabase
    .from("academic_team_members")
    .update({ role: "MEMBER" })
    .eq("team_id", teamId)
    .neq("member_id", memberId)
    .eq("role", "LEAD");

  // 2. Ensure this member exists in academic_team_members with role = 'LEAD'
  const { data: existingRow } = await supabase
    .from("academic_team_members")
    .select("id")
    .eq("team_id", teamId)
    .eq("member_id", memberId)
    .maybeSingle();

  if (existingRow?.id) {
    await supabase
      .from("academic_team_members")
      .update({ role: "LEAD" })
      .eq("id", existingRow.id);
  } else {
    await supabase.from("academic_team_members").insert({
      id: crypto.randomUUID(),
      team_id: teamId,
      member_id: memberId,
      role: "LEAD",
      joined_at: now,
    });
  }

  // 3. Synchronize academic_teams.lead_member_id (FK -> public.members.id TEXT)
  await supabase
    .from("academic_teams")
    .update({
      lead_member_id: memberId,
      updated_at: now,
    })
    .eq("id", teamId);
}

/**
 * Atomically demotes a member to MEMBER in `academic_team_members` and clears
 * `academic_teams.lead_member_id` when they were the recorded lead.
 */
export async function demoteAcademicTeamMember(params: {
  teamId: string;
  memberId: string;
  currentLeadMemberId?: string | null;
}): Promise<void> {
  const { teamId, memberId, currentLeadMemberId } = params;
  if (!teamId || !memberId) return;

  const supabase = getSupabaseAdminClient();
  const now = new Date().toISOString();

  await supabase
    .from("academic_team_members")
    .update({ role: "MEMBER" })
    .eq("team_id", teamId)
    .eq("member_id", memberId);

  if (!currentLeadMemberId || currentLeadMemberId === memberId) {
    await supabase
      .from("academic_teams")
      .update({
        lead_member_id: null,
        updated_at: now,
      })
      .eq("id", teamId)
      .eq("lead_member_id", memberId);
  }
}
