import {
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
  type UseMutationOptions,
  type UseQueryOptions,
} from "@tanstack/react-query";
import type { ProblemError } from "../errors";
import { resolveIdempotencyKey } from "../idempotency";

/** Extra options for query hooks (everything except the key and fetcher). */
export type QueryOptions<T> = Omit<UseQueryOptions<T, ProblemError, T, QueryKey>, "queryKey" | "queryFn">;

/** Every command takes an optional idempotency key; pass the one from useIdempotentSubmit(). */
export interface IdempotentVariables {
  idempotencyKey?: string;
}

export type CommandOptions<TData, TVariables> = Omit<
  UseMutationOptions<TData, ProblemError, TVariables>,
  "mutationFn"
>;

/**
 * Builds a mutation hook body: sends one idempotency key per mutate() call (reused by TanStack
 * retries), then runs the precise invalidation before the caller's onSuccess. Commands are never
 * optimistic (INV-23): the cache changes only after the server accepted the command.
 */
export function useCommand<TData, TVariables extends IdempotentVariables>(
  send: (variables: TVariables, idempotencyKey: string) => Promise<TData>,
  afterSuccess: (queryClient: QueryClient, data: TData, variables: TVariables) => Promise<unknown> | void,
  options?: CommandOptions<TData, TVariables>,
) {
  const queryClient = useQueryClient();
  return useMutation<TData, ProblemError, TVariables>({
    ...options,
    mutationFn: (variables) => send(variables, resolveIdempotencyKey(variables)),
    onSuccess: async (data, variables, onMutateResult, context) => {
      await afterSuccess(queryClient, data, variables);
      await options?.onSuccess?.(data, variables, onMutateResult, context);
    },
  });
}

/** Invalidates several keys in parallel. */
export function invalidate(queryClient: QueryClient, ...keys: QueryKey[]): Promise<void[]> {
  return Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}
