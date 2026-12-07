import { toast } from "sonner";
import { useRouter, useSearchParams } from "next/navigation";
import { InferRequestType, InferResponseType } from "hono";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { client } from "@/lib/rpc";
import { parseApiResponse } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { safeRedirectPath } from "@/lib/sanitize";

type ResponseType = InferResponseType<typeof client.api.auth.login["$post"]>;
type RequestType = InferRequestType<typeof client.api.auth.login["$post"]>;

export const useLogin = () => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();

  const mutation = useMutation<
    ResponseType,
    Error,
    RequestType
  >({
    mutationFn: async ({ json }) => {
      const response = await client.api.auth.login["$post"]({ json });
      return parseApiResponse<ResponseType>(response, "Failed to login");
    },
    onSuccess: () => {
      toast.success("Logged in");
      const redirectUrl = safeRedirectPath(searchParams.get("redirect"));
      router.push(redirectUrl);
      router.refresh();
      queryClient.invalidateQueries({ queryKey: queryKeys.auth.current() });
    },
    onError: () => {
      toast.error("Failed to log in");
    },
  });

  return mutation;
};
