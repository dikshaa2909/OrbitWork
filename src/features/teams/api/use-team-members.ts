import { useQuery } from "@tanstack/react-query";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import { Member } from "@/features/members/types";

export const useGetTeamMembers = (teamId?: string) => {
  return useQuery({
    enabled: Boolean(teamId),
    queryKey: queryKeys.teams.members(teamId || ""),
    queryFn: async () => {
      if (!teamId) return [];
      const res = await client.api.teams[":teamId"].members.$get({
        param: { teamId },
      });
      const { data } = await parseApiResponse<{ data: Member[] }>(
        res,
        "Failed to fetch team members"
      );
      return data;
    },
  });
};

export const useAddTeamMember = createApiMutation<
  unknown,
  { teamId: string; memberId: string }
>({
  mutationFn: async ({ teamId, memberId }) => {
    const res = await client.api.teams[":teamId"].members.$post({
      param: { teamId },
      json: { memberId },
    });
    return parseApiResponse(res, "Failed to add team member");
  },
  successMessage: "Member added to team",
  errorMessage: "Failed to add member to team",
  invalidateKeys: (_, { teamId }) => [
    queryKeys.teams.members(teamId),
    queryKeys.teams.all(),
    queryKeys.teams.hierarchyAll(),
  ],
});

export const useRemoveTeamMember = createApiMutation<
  unknown,
  { teamId: string; memberId: string }
>({
  mutationFn: async ({ teamId, memberId }) => {
    const res = await client.api.teams[":teamId"].members[":memberId"].$delete({
      param: { teamId, memberId },
    });
    return parseApiResponse(res, "Failed to remove member from team");
  },
  successMessage: "Member removed from team",
  errorMessage: "Failed to remove member from team",
  invalidateKeys: (_, { teamId }) => [
    queryKeys.teams.members(teamId),
    queryKeys.teams.all(),
    queryKeys.teams.hierarchyAll(),
  ],
});
