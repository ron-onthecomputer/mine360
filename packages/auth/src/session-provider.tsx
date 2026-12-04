import { onSessionExpired } from "@mine360/api-client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { restoreSession, useSessionStore } from "./session";

/** Restores the session on app load and signs out when the session cannot be refreshed. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  useEffect(() => {
    void restoreSession(queryClient);
    return onSessionExpired(() => {
      queryClient.clear();
      useSessionStore.getState().setStatus("signed-out");
    });
  }, [queryClient]);
  return children;
}
