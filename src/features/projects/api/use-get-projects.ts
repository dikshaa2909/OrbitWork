import { useQuery } from "@tanstack/react-query";

import { client } from "@/lib/rpc";

interface UseGetProjectsProps {
  workspaceId: string;
  enabled?: boolean;
};

export const useGetProjects = ({
  workspaceId,
  enabled = true,
}: UseGetProjectsProps) => {
  const query = useQuery({
    enabled: Boolean(workspaceId) && enabled,
    queryKey: ["projects", workspaceId],
    queryFn: async () => {
      const response = await client.api.projects.$get({
        query: { workspaceId },
      });

      if (!response.ok) {
        throw new Error("Failed to fetch projects");
      }

      const { data } = await response.json();
      return data;
    },
  });

  return query;
};
