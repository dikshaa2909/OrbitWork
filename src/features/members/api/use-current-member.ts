import { Member } from "../types";
import { useWorkspaceBootstrap } from "@/features/workspaces/api/use-workspace-bootstrap";

interface UseCurrentMemberProps {
  workspaceId?: string;
}

export const useCurrentMember = ({ workspaceId }: UseCurrentMemberProps = {}) => {
  const query = useWorkspaceBootstrap({ workspaceId });

  return {
    ...query,
    data: (query.data?.member ?? null) as Member | null | undefined,
  };
};
