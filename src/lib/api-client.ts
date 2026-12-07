"use client";

import {
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { toast } from "sonner";

/**
 * Parses a Hono RPC / fetch `Response`, throwing a descriptive `Error` extracted
 * from the JSON `{ error | message }` payload when `!response.ok`.
 */
export async function parseApiResponse<T>(
  response: Response,
  fallbackMessage = "Request failed"
): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?:
        | string
        | { issues?: Array<{ path?: (string | number)[]; message: string }> };
      message?: string;
    } | null;
    const message =
      typeof body?.error === "string"
        ? body.error
        : typeof body?.error === "object" && body.error?.issues?.[0]?.message
        ? `${body.error.issues[0].path?.join(".") || "Field"}: ${body.error.issues[0].message}`
        : body?.message || fallbackMessage;
    throw new Error(message);
  }

  return (await response.json()) as T;
}

export interface CreateApiMutationOptions<TResponse, TRequest> {
  mutationFn: (request: TRequest) => Promise<TResponse>;
  invalidateKeys?:
    | ReadonlyArray<QueryKey>
    | ((data: TResponse, variables: TRequest) => ReadonlyArray<QueryKey>);
  successMessage?: string | ((data: TResponse) => string);
  errorMessage?: string;
  onSuccess?: (
    data: TResponse,
    variables: TRequest,
    queryClient: QueryClient
  ) => void | Promise<void>;
}

/**
 * Factory for TanStack Query v5 mutation hooks with uniform toast notifications,
 * error propagation, and centralized `queryKeys` invalidations.
 */
export function createApiMutation<
  TResponse,
  TRequest,
  TError extends Error = Error,
>(options: CreateApiMutationOptions<TResponse, TRequest>) {
  return () => {
    const queryClient = useQueryClient();

    return useMutation<TResponse, TError, TRequest>({
      mutationFn: options.mutationFn,
      onSuccess: async (data, variables) => {
        if (options.successMessage) {
          const msg =
            typeof options.successMessage === "function"
              ? options.successMessage(data)
              : options.successMessage;
          toast.success(msg);
        }

        const keys =
          typeof options.invalidateKeys === "function"
            ? options.invalidateKeys(data, variables)
            : options.invalidateKeys || [];

        if (keys.length > 0) {
          await Promise.all(
            keys.map((queryKey) => queryClient.invalidateQueries({ queryKey }))
          );
        }

        if (options.onSuccess) {
          await options.onSuccess(data, variables, queryClient);
        }
      },
      onError: (err) => {
        toast.error(err.message || options.errorMessage || "Operation failed");
      },
    });
  };
}
