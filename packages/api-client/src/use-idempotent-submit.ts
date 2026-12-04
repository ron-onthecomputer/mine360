import { useCallback, useRef, useState } from "react";
import { newIdempotencyKey } from "./idempotency";

/** Deterministic JSON of a payload (sorted keys) so equal payloads compare equal. */
export function stableStringify(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    const name = typeof File !== "undefined" && value instanceof File ? value.name : "";
    return JSON.stringify(`blob:${name}:${value.size}:${value.type}`);
  }
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export type SubmitState = "idle" | "saving" | "saved" | "failed";

export interface IdempotentSubmit {
  /**
   * Sends one submission. The idempotency key is created on the first attempt and reused on
   * every retry of the same payload (INV-09). A changed payload is a new submission with a new
   * key (the server rejects one key with two bodies: IDEMPOTENCY_KEY_REUSED). Success clears it.
   */
  run: <T>(payload: unknown, send: (idempotencyKey: string) => Promise<T>) => Promise<T>;
  /** Drops the pending key, e.g. when the form is reset or closed. */
  reset: () => void;
  /** The key the next run() of the same payload will use (null when none is pending). */
  getPendingKey: () => string | null;
  /** For "Saving… / Saved / Not saved – Retry" buttons. */
  state: SubmitState;
}

export function useIdempotentSubmit(): IdempotentSubmit {
  const pending = useRef<{ key: string; fingerprint: string } | null>(null);
  const [state, setState] = useState<SubmitState>("idle");

  const run = useCallback(async <T,>(payload: unknown, send: (idempotencyKey: string) => Promise<T>): Promise<T> => {
    const fingerprint = stableStringify(payload);
    if (!pending.current || pending.current.fingerprint !== fingerprint) {
      pending.current = { key: newIdempotencyKey(), fingerprint };
    }
    const { key } = pending.current;
    setState("saving");
    try {
      const result = await send(key);
      if (pending.current?.key === key) pending.current = null;
      setState("saved");
      return result;
    } catch (error) {
      setState("failed");
      throw error;
    }
  }, []);

  const reset = useCallback(() => {
    pending.current = null;
    setState("idle");
  }, []);

  const getPendingKey = useCallback(() => pending.current?.key ?? null, []);

  return { run, reset, getPendingKey, state };
}
