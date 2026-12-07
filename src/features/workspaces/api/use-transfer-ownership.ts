import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseTransferOwnershipProps {
  param: {
    workspaceId: string;
  };
  json: {
    targetMemberId: string;
  };
}

export const useTransferOwnership = createApiMutation<
  { success: boolean; message: string },
  UseTransferOwnershipProps
>({
  mutationFn: async ({ param, json }) => {
    const response = await client.api.workspaces[":workspaceId"]["transfer-ownership"].$post({
      param,
      json,
    });
    return parseApiResponse<{ success: boolean; message: string }>(
      response,
      "Failed to transfer ownership"
    );
  },
  successMessage: "Workspace ownership transferred",
  errorMessage: "Failed to transfer ownership",
  invalidateKeys: (_, variables) => [
    queryKeys.workspaces.all(),
    queryKeys.workspaces.detail(variables.param.workspaceId),
    queryKeys.workspaces.bootstrapRoot(variables.param.workspaceId),
    queryKeys.members.list(variables.param.workspaceId),
    queryKeys.members.current(variables.param.workspaceId),
  ],
});
