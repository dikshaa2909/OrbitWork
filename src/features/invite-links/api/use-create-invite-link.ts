import { createApiMutation, parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface CreateInviteLinkPayload {
  workspaceId: string;
  roleId?: string;
  target_role?: "FACULTY_GUIDE" | "STUDENT_LEAD" | "STUDENT" | "MEMBER" | "ADMIN" | "VIEWER";
  academic_team_id?: string;
  batch_id?: string;
  label?: string;
  expiresAt?: string;
  maxUses?: number;
}

export const useCreateInviteLink = createApiMutation<
  { data: { code?: string; id?: string; [key: string]: unknown } },
  CreateInviteLinkPayload
>({
  mutationFn: async (json) => {
    const response = await client.api["invite-links"].$post({ json });
    return parseApiResponse(response, "Failed to generate invite link");
  },
  successMessage: "Role-bound invite link generated",
  errorMessage: "Failed to generate invite link",
  invalidateKeys: [queryKeys.inviteLinks.all()],
});
