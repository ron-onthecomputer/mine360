import { isProblemError } from "@mine360/api-client";
import { QueryClient } from "@tanstack/react-query";

/** Retry a read once, and only when retrying can help (no answer, timeout, 429, 5xx); never a 403 or 404. */
function retryRead(failureCount: number, error: unknown): boolean {
  return failureCount < 1 && (!isProblemError(error) || error.isRetryable);
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: retryRead, refetchOnWindowFocus: true },
      // Mutations never retry automatically: retries reuse an Idempotency-Key explicitly (INV-09, INV-23).
      mutations: { retry: 0 },
    },
  });
}
