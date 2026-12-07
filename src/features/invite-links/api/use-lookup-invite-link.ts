import { useQuery } from "@tanstack/react-query";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { client } from "@/lib/rpc";

interface UseLookupInviteLinkProps {
  code: string;
}

export const useLookupInviteLink = ({ code }: UseLookupInviteLinkProps) => {
  return useQuery({
    enabled: Boolean(code),
    retry: false,
    queryKey: queryKeys.inviteLinks.lookup(code),
    queryFn: async () => {
      const response = await client.api["invite-links"].lookup.$get({
        query: { code },
      });
      const { data } = await parseApiResponse<
        Extract<Awaited<ReturnType<Awaited<ReturnType<(typeof client.api)["invite-links"]["lookup"]["$get"]>>["json"]>>, { data: unknown }>
      >(response, "Invalid or expired invite link");
      return data;
    },
  });
};
