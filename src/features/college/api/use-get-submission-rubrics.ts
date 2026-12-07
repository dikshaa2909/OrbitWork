import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";
import type { Rubric, RubricCriteria, Submission } from "../types";

export interface SubmissionRubricsResponse {
  submission: Submission;
  rubrics: (Rubric & {
    criteria: (RubricCriteria & {
      current_score: number | null;
      feedback: string | null;
    })[];
  })[];
}

interface UseGetSubmissionRubricsProps {
  submissionId?: string | null;
}

export const useGetSubmissionRubrics = ({
  submissionId,
}: UseGetSubmissionRubricsProps = {}) => {
  return useQuery({
    enabled: Boolean(submissionId),
    queryKey: queryKeys.college.submissionRubrics(submissionId || ""),
    queryFn: async () => {
      if (!submissionId) return null;
      const res = await client.api.college.submissions[":submissionId"].rubrics.$get({
        param: { submissionId },
      });
      const { data } = await parseApiResponse<{ data: SubmissionRubricsResponse }>(
        res,
        "Failed to fetch submission rubrics"
      );
      return data;
    },
  });
};
