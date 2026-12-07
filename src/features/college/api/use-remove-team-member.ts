import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.college.teams)[":teamId"]["members"][":memberId"]["$delete"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.college.teams)[":teamId"]["members"][":memberId"]["$delete"]
>;

export const useRemoveTeamMember = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param }) => {
    const res = await client.api.college.teams[":teamId"].members[":memberId"].$delete({
      param,
    });
    return parseApiResponse<ResponseType>(res, "Failed to remove member");
  },
  successMessage: "Student removed from group",
  errorMessage: "Failed to remove student",
  invalidateKeys: [
    queryKeys.college.guideDashboardAll(),
    queryKeys.college.teamsAll(),
    queryKeys.college.batchOverviewAll(),
    queryKeys.college.studentGroupAll(),
    queryKeys.workspaces.bootstrapAll(),
  ],
});
