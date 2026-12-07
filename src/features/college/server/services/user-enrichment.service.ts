import { DATABASE_ID, MEMBERS_ID } from "@/config";
import { hydrateWorkspaceMembers } from "@/lib/permissions/server";
import { Query, type Databases } from "@/lib/supabase";

export interface ResolvedCollegeUser {
  /** Canonical `public.members.id` (TEXT) */
  id: string;
  userId: string;
  name: string;
  email: string;
}

interface MemberLookupRow {
  $id?: string;
  id: string;
  userId: string;
  name?: string;
  email?: string;
}

/**
 * Fetches workspace members (optionally scoped to a set of `member.id` or `userId` values),
 * batch-hydrates display names/emails from `public.profiles` via `hydrateWorkspaceMembers()`,
 * and indexes results by both `member.id` and `member.userId`.
 */
export async function resolveWorkspaceUserDirectory(
  databases: Databases,
  workspaceId: string,
  memberOrUserIds?: string[]
): Promise<Map<string, ResolvedCollegeUser>> {
  const map = new Map<string, ResolvedCollegeUser>();

  let rows: MemberLookupRow[] = [];

  if (memberOrUserIds && memberOrUserIds.length > 0) {
    const uniqueIds = Array.from(new Set(memberOrUserIds.filter(Boolean)));
    if (uniqueIds.length === 0) return map;

    const [byMemberId, byUserId] = await Promise.all([
      databases
        .listDocuments<MemberLookupRow>(DATABASE_ID, MEMBERS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.contains("id", uniqueIds),
        ])
        .catch(() => ({ documents: [] as MemberLookupRow[] })),
      databases
        .listDocuments<MemberLookupRow>(DATABASE_ID, MEMBERS_ID, [
          Query.equal("workspaceId", workspaceId),
          Query.contains("userId", uniqueIds),
        ])
        .catch(() => ({ documents: [] as MemberLookupRow[] })),
    ]);

    const seenMemberIds = new Set<string>();
    for (const m of [...byMemberId.documents, ...byUserId.documents]) {
      const id = m.id || m.$id;
      if (id && !seenMemberIds.has(id)) {
        seenMemberIds.add(id);
        rows.push({ ...m, id });
      }
    }
  } else {
    const allMembers = await databases
      .listDocuments<MemberLookupRow>(DATABASE_ID, MEMBERS_ID, [
        Query.equal("workspaceId", workspaceId),
      ])
      .catch(() => ({ documents: [] as MemberLookupRow[] }));
    rows = allMembers.documents.map((m) => ({ ...m, id: m.id || m.$id || "" })).filter((m) => Boolean(m.id));
  }

  if (rows.length === 0) return map;

  const hydrated = await hydrateWorkspaceMembers(rows);
  for (const m of hydrated) {
    const canonicalId = m.id || m.$id || "";
    const resolved: ResolvedCollegeUser = {
      id: canonicalId,
      userId: m.userId,
      name: m.name || m.email?.split("@")[0] || "Member",
      email: m.email || "",
    };
    if (canonicalId) map.set(canonicalId, resolved);
    if (m.userId) map.set(m.userId, resolved);
  }

  return map;
}
