import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { parseApiResponse } from "@/lib/api-client";
import { client } from "@/lib/rpc";

interface ResetPasswordProps {
  json: {
    email: string;
  };
}

export const useResetPassword = () => {
  return useMutation<
    { success: boolean; message: string },
    Error,
    ResetPasswordProps
  >({
    mutationFn: async ({ json }) => {
      const response = await client.api.auth["reset-password"].$post({ json });
      return parseApiResponse<{ success: boolean; message: string }>(
        response,
        "Failed to send reset link"
      );
    },
    onSuccess: (data) => {
      toast.success(data.message || "Password reset link sent to your email");
    },
    onError: (error) => {
      toast.error(error.message || "Failed to send reset link");
    },
  });
};
