import { InferRequestType, InferResponseType } from "hono";
import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type ResponseType = InferResponseType<
  (typeof client.api.college.submissions)[":submissionId"]["grade"]["$post"],
  200
>;
type RequestType = InferRequestType<
  (typeof client.api.college.submissions)[":submissionId"]["grade"]["$post"]
>;

export const useGradeSubmission = createApiMutation<ResponseType, RequestType>({
  mutationFn: async ({ param, json }) => {
    const res = await client.api.college.submissions[":submissionId"].grade.$post({
      param,
      json,
    });
    return parseApiResponse<ResponseType>(res, "Failed to grade submission");
  },
  successMessage: "Evaluation recorded",
  errorMessage: "Failed to record evaluation",
  invalidateKeys: (_, variables) => [
    queryKeys.college.milestonesAll(),
    queryKeys.college.teamMilestonesAll(),
    queryKeys.college.hodMilestoneOverviewAll(),
    queryKeys.college.guideSubmissionsAll(),
    queryKeys.college.submissionRubrics(variables.param.submissionId),
    queryKeys.college.studentGroupAll(),
  ],
});
