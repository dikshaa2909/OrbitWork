import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.college.batches)[":batchId"]["teams"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.college.batches)[":batchId"]["teams"]["$post"]
>;

export const useCreateAcademicTeam = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const res = await client.api.college.batches[":batchId"].teams.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(res, "Failed to create team");
  },
  successMessage: "Project group created successfully",
  errorMessage: "Failed to register team",
  invalidateKeys: (_, variables) => [
    queryKeys.college.teams(variables.param.batchId),
    queryKeys.college.guideDashboardAll(),
    queryKeys.college.guideGroupsAll(),
    queryKeys.college.batchOverviewAll(),
    queryKeys.college.batchesAll(),
    queryKeys.workspaces.bootstrapAll(),
    queryKeys.projects.all(),
  ],
});
