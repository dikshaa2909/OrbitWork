import { DATABASE_ID, MEMBERS_ID } from "@/config";
import type { Member } from "@/features/members/types";
import type { Databases, QueryFilter } from "@/lib/supabase";

export const eqFilter = (attribute: string, value: unknown): QueryFilter => ({
  method: "equal",
  attribute,
  values: [value],
});

export const containsFilter = (attribute: string, values: unknown[]): QueryFilter => ({
  method: "contains",
  attribute,
  values,
});

export const orderAscFilter = (attribute: string): QueryFilter => ({
  method: "orderAsc",
  attribute,
});

export const limitFilter = (limit: number): QueryFilter => ({
  method: "limit",
  values: [limit],
});

/**
 * Verifies that `candidateMemberId` resolves to a `public.members.id` (`TEXT`) row
 * inside `workspaceId` (blocking cross-workspace member IDOR and raw auth.users UUIDs).
 */
export async function verifyWorkspaceMemberId<T extends { workspaceId: string } = Member>(
  databases: Databases,
  workspaceId: string,
  candidateMemberId: string
): Promise<T | null> {
  if (!candidateMemberId) return null;
  const target = await databases
    .getDocument<T>(DATABASE_ID, MEMBERS_ID, candidateMemberId)
    .catch(() => null);
  if (!target || target.workspaceId !== workspaceId) {
    return null;
  }
  return target;
}
