import { useQuery } from "@tanstack/react-query";
import { InferResponseType } from "hono";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

type StudentGroupResponse = InferResponseType<
  (typeof client.api.college)["student"]["my-group"]["$get"],
  200
>;

interface UseGetStudentGroupProps {
  workspaceId: string;
}

export const useGetStudentGroup = ({ workspaceId }: UseGetStudentGroupProps) => {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: queryKeys.college.studentGroup(workspaceId),
    queryFn: async () => {
      const res = await client.api.college.student["my-group"].$get({
        query: { workspaceId },
      });
      const { data } = await parseApiResponse<StudentGroupResponse>(
        res,
        "Failed to fetch student group"
      );
      return data;
    },
  });
};
