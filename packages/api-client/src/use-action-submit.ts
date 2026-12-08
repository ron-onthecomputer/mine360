import { problemMessage } from "./errors";
import { applyServerErrors } from "./forms";
import { useIdempotentSubmit } from "./use-idempotent-submit";
import { useCallback, useState } from "react";
import type { FieldPath, FieldValues, UseFormSetError } from "react-hook-form";

export interface ActionSubmitOptions<T extends FieldValues> {
  setError: UseFormSetError<T>;
  /** Form fields that can receive server errors. */
  fields: readonly FieldPath<T>[];
  /** Server field path → form field, e.g. "measurement.quantity" → "quantity". */
  mapField?: (serverPath: string) => string;
  /** Field for a code without field errors, e.g. BOOKING_CONFLICT → primary_equipment_id. */
  codeFields?: Partial<Record<string, FieldPath<T>>>;
}

/**
 * Sends one command that needs the server (INV-23): one Idempotency-Key per submission, reused on
 * Retry of the same payload (INV-09); server errors go back onto fields (INV-07), the rest is
 * shown as a visible failure.
 */
export function useActionSubmit<T extends FieldValues>({ setError, fields, mapField, codeFields }: ActionSubmitOptions<T>) {
  const submit = useIdempotentSubmit();
  const [failure, setFailure] = useState<string | null>(null);

  const run = useCallback(
    async <R,>(payload: unknown, send: (idempotencyKey: string) => Promise<R>): Promise<R | undefined> => {
      setFailure(null);
      try {
        return await submit.run(payload, send);
      } catch (error) {
        const mapped: UseFormSetError<T> = (name, err, opts) =>
          setError((mapField ? mapField(String(name)) : name) as FieldPath<T>, err, opts);
        const allowed = mapField ? undefined : fields;
        applyServerErrors(error, mapped, { fields: allowed, codeFields });
        const message = problemMessage(error);
        setFailure(`${message.title}. ${message.detail}`.trim());
        return undefined;
      }
    },
    [submit, setError, fields, mapField, codeFields],
  );

  return { run, state: submit.state, failure, reset: submit.reset };
}
