import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.college.teams)[":teamId"]["assign-guide"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.college.teams)[":teamId"]["assign-guide"]["$post"]
>;

export const useAssignGuide = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const res = await client.api.college.teams[":teamId"]["assign-guide"].$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(res, "Failed to assign guide");
  },
  successMessage: "Faculty guide assigned",
  errorMessage: "Failed to assign guide",
  invalidateKeys: [
    queryKeys.college.teamsAll(),
    queryKeys.college.batchOverviewAll(),
    queryKeys.college.guideDashboardAll(),
    queryKeys.college.guideGroupsAll(),
    queryKeys.workspaces.bootstrapAll(),
  ],
});
