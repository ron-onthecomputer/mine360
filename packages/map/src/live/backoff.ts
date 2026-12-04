export interface BackoffOptions {
  /** First retry delay (ms). Default 1000. */
  initialMs?: number;
  /** Longest delay (ms). Default 30 000. */
  maxMs?: number;
  /** ± share of random jitter so many clients do not reconnect at once. Default 0.2. */
  jitter?: number;
  /** Random source in [0, 1); injectable for tests. */
  random?: () => number;
}

/** Exponential backoff: attempt 1 → ~1 s, 2 → ~2 s, 3 → ~4 s … capped at maxMs. */
export function backoffDelay(attempt: number, options: BackoffOptions = {}): number {
  const initial = options.initialMs ?? 1000;
  const max = options.maxMs ?? 30_000;
  const jitter = options.jitter ?? 0.2;
  const random = options.random ?? Math.random;
  const base = Math.min(max, initial * 2 ** Math.max(0, attempt - 1));
  const spread = base * jitter * (random() * 2 - 1);
  return Math.max(0, Math.round(Math.min(max, base + spread)));
}
