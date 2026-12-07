import { toast } from "sonner";
import { InferResponseType } from "hono";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { client } from "@/lib/rpc";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";

type ResponseType = InferResponseType<typeof client.api.auth.logout["$post"]>;

export const useLogout = () => {
  const router = useRouter();
  const queryClient = useQueryClient();

  const mutation = useMutation<
    ResponseType,
    Error
  >({
    mutationFn: async () => {
      const response = await client.api.auth.logout["$post"]();
      return parseApiResponse<ResponseType>(response, "Failed to logout");
    },
    onSuccess: () => {
      toast.success("Logged out");
      router.refresh();
      queryClient.invalidateQueries({ queryKey: queryKeys.auth.current() });
      queryClient.invalidateQueries({ queryKey: queryKeys.workspaces.all() });
    },
    onError: () => {
      toast.error("Failed to log out");
    }
  });

  return mutation;
};
