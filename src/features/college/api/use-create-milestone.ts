import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.college.batches)[":batchId"]["milestones"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.college.batches)[":batchId"]["milestones"]["$post"]
>;

export const useCreateMilestone = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const res = await client.api.college.batches[":batchId"].milestones.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(res, "Failed to create milestone");
  },
  successMessage: "Review milestone created",
  errorMessage: "Failed to create milestone",
  invalidateKeys: (_, variables) => [
    queryKeys.college.milestones(variables.param.batchId),
    queryKeys.college.hodMilestoneOverview(variables.param.batchId),
    queryKeys.college.teamMilestonesAll(),
    queryKeys.college.batchesAll(),
  ],
});
