import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.college.teams)[":teamId"]["members"][":memberId"]["role"]["$patch"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.college.teams)[":teamId"]["members"][":memberId"]["role"]["$patch"]
>;

export const useUpdateTeamMemberRole = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const res = await client.api.college.teams[":teamId"].members[":memberId"].role.$patch({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(res, "Failed to update member role");
  },
  successMessage: (data) =>
    data.data.role === "LEAD"
      ? "Student promoted to Team Lead"
      : "Role updated to Member",
  errorMessage: "Failed to update member role",
  invalidateKeys: [
    queryKeys.college.guideDashboardAll(),
    queryKeys.college.teamsAll(),
    queryKeys.college.batchOverviewAll(),
    queryKeys.college.studentGroupAll(),
    queryKeys.college.personaAll(),
    queryKeys.workspaces.bootstrapAll(),
    queryKeys.members.all(),
  ],
});
