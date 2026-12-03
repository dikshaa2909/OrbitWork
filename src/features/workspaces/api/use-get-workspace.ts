import { useWorkspaceBootstrap } from "./use-workspace-bootstrap";

interface UseGetWorkspaceProps {
  workspaceId: string;
}

export const useGetWorkspace = ({ workspaceId }: UseGetWorkspaceProps) => {
  const query = useWorkspaceBootstrap({ workspaceId });

  return {
    ...query,
    data: query.data?.workspace,
  };
};
