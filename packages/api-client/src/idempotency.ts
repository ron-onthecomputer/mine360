import { v7 as uuidv7 } from "uuid";

export const IDEMPOTENCY_HEADER = "Idempotency-Key";

/** A new idempotency key (uuid v7). Create ONE per user submission and reuse it on retries (INV-09). */
export function newIdempotencyKey(): string {
  return uuidv7();
}

const keysByVariables = new WeakMap<object, string>();

/**
 * The key for one mutation call. When the caller did not pass one, a key is created and remembered
 * for this variables object, so TanStack Query retries of the same mutate() call reuse it.
 */
export function resolveIdempotencyKey(variables: { idempotencyKey?: string }): string {
  if (variables.idempotencyKey) return variables.idempotencyKey;
  let key = keysByVariables.get(variables);
  if (!key) {
    key = newIdempotencyKey();
    keysByVariables.set(variables, key);
  }
  return key;
}
