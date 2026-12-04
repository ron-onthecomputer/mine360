import type { LoginRequest, LoginResponse, Me } from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { getMe, login, logout } from "../endpoints/auth";
import { queryKeys } from "../query-keys";
import { setAccessToken } from "../session";
import { useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useMe(options?: QueryOptions<Me>) {
  return useQuery({ ...options, queryKey: queryKeys.me(), queryFn: ({ signal }) => getMe({ signal }) });
}

export interface LoginVariables extends IdempotentVariables {
  body: LoginRequest;
}

/** Stores the access token in memory and seeds the `me` query. */
export function useLoginMutation(options?: CommandOptions<LoginResponse, LoginVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => login(body, { idempotencyKey }),
    (queryClient, data) => {
      setAccessToken(data.access_token);
      queryClient.setQueryData(queryKeys.me(), data.me);
    },
    options,
  );
}

/** Clears the token and every cached query, so the next user never sees this user's data. */
/**
 * Sign-out must work with no connection: the request is tried at once (networkMode "always",
 * never paused while offline) and the caller signs out locally if it fails.
 */
export function useLogoutMutation(options?: CommandOptions<unknown, IdempotentVariables>) {
  return useCommand(
    (_variables, idempotencyKey) => logout({ idempotencyKey }),
    (queryClient) => {
      setAccessToken(null);
      queryClient.clear();
    },
    { networkMode: "always", retry: false, ...options },
  );
}
