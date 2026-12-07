import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.college.milestones)[":milestoneId"]["submit"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.college.milestones)[":milestoneId"]["submit"]["$post"]
>;

export const useSubmitMilestone = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const res = await client.api.college.milestones[":milestoneId"].submit.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(res, "Failed to submit milestone");
  },
  successMessage: "Deliverable submitted for review",
  errorMessage: "Failed to submit milestone",
  invalidateKeys: [
    queryKeys.college.milestonesAll(),
    queryKeys.college.teamMilestonesAll(),
    queryKeys.college.hodMilestoneOverviewAll(),
    queryKeys.college.guideSubmissionsAll(),
    queryKeys.college.studentGroupAll(),
  ],
});
