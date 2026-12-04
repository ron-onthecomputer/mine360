import {
  getMe,
  normaliseError,
  queryKeys,
  refreshSession,
  setAccessToken,
  useLogoutMutation,
  useMe as useMeQuery,
} from "@mine360/api-client";
import type { Me, Permission } from "@mine360/schemas";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { create } from "zustand";
import { hasPermission } from "./permissions";

/**
 * "reconnecting": the session could not be checked because there is no answer (no signal, timeout,
 * 5xx). The user is not signed out for that; the check repeats when the connection returns.
 */
export type SessionStatus = "loading" | "reconnecting" | "signed-in" | "signed-out";

interface SessionState {
  status: SessionStatus;
  setStatus: (status: SessionStatus) => void;
}

/**
 * Session status only. The access token stays in memory inside @mine360/api-client; the refresh
 * token is an httpOnly cookie. `me` is server state in TanStack Query.
 */
export const useSessionStore = create<SessionState>()((set) => ({
  status: "loading",
  setStatus: (status) => set({ status }),
}));

let bootstrap: Promise<void> | null = null;

/** How often a session check that got no answer is repeated (ms), besides the "online" event. */
export const SESSION_RETRY_MS = 15_000;

function attemptRestore(queryClient: QueryClient): Promise<void> {
  return refreshSession()
    .then(() => queryClient.fetchQuery({ queryKey: queryKeys.me(), queryFn: ({ signal }) => getMe({ signal }) }))
    .then(() => useSessionStore.getState().setStatus("signed-in"))
    .catch((error: unknown) => {
      setAccessToken(null);
      // No answer is not a "no": keep the user, and try again when the connection returns.
      if (normaliseError(error).isRetryable) {
        useSessionStore.getState().setStatus("reconnecting");
        return waitForConnection().then(() => attemptRestore(queryClient));
      }
      useSessionStore.getState().setStatus("signed-out");
    });
}

/** Resolves on the next "online" event or after SESSION_RETRY_MS, whichever comes first. */
function waitForConnection(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener("online", done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, SESSION_RETRY_MS);
    window.addEventListener("online", done);
  });
}

/** Exchanges the refresh cookie for an access token and loads /me. Runs once per page load. */
export function restoreSession(queryClient: QueryClient): Promise<void> {
  bootstrap ??= attemptRestore(queryClient);
  return bootstrap;
}

/** For tests: forget the page-load bootstrap so the next provider restores again. */
export function resetSessionForTests(): void {
  bootstrap = null;
  setAccessToken(null);
  useSessionStore.setState({ status: "loading" });
}

export function useSession() {
  const status = useSessionStore((s) => s.status);
  const me = useMe();
  return { status, me };
}

/** The signed-in user, or null while loading or signed out. */
export function useMe(): Me | null {
  const status = useSessionStore((s) => s.status);
  const query = useMeQuery({ enabled: status === "signed-in", staleTime: 5 * 60_000 });
  return status === "signed-in" ? (query.data ?? null) : null;
}

/** hasPermission() for the signed-in user. */
export function usePermission(permission: Permission | readonly Permission[], sectionId?: string): boolean {
  return hasPermission(useMe(), permission, sectionId);
}

/** Marks the session signed in after a successful login (the login mutation stored the token and me). */
export function useMarkSignedIn(): () => void {
  return useCallback(() => useSessionStore.getState().setStatus("signed-in"), []);
}

/**
 * Signs out: the server clears the refresh cookie; locally the token and every cached query are
 * dropped even if the server cannot be reached, so the next user never sees this user's data.
 */
export function useSignOut(): () => Promise<void> {
  const logout = useLogoutMutation();
  const queryClient = useQueryClient();
  return useCallback(async () => {
    try {
      await logout.mutateAsync({});
    } catch {
      setAccessToken(null);
      queryClient.clear();
    } finally {
      useSessionStore.getState().setStatus("signed-out");
    }
  }, [logout, queryClient]);
}
