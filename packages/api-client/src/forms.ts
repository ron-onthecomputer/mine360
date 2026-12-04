import type { FieldPath, FieldValues, UseFormSetError } from "react-hook-form";
import { normaliseError, type ProblemError } from "./errors";

export interface ApplyServerErrorsOptions<T extends FieldValues> {
  /**
   * Field paths this form owns. Server errors for other fields are not set on the form; their
   * messages go to `message` instead. Default: every field the server names.
   */
  fields?: readonly FieldPath<T>[];
  /**
   * Field to show a code on when the server sends no field errors, e.g.
   * `{ BOOKING_CONFLICT: "primary_equipment_id", TANK_MISMATCH: "tank_capacity_l" }` (INV-06).
   */
  codeFields?: Partial<Record<string, FieldPath<T>>>;
}

export interface ApplyServerErrorsResult {
  problem: ProblemError;
  /** Form field paths that received a server error. */
  appliedFields: string[];
  /** Message for a toast / error summary, or null when everything landed on fields. */
  message: string | null;
}

/** "support_equipment_ids[1]" → "support_equipment_ids.1"; "measurement.quantity" unchanged. */
export function toFieldPath(serverField: string): string {
  return serverField.replace(/\[(\d+)\]/g, ".$1").replace(/^\./, "");
}

/**
 * Maps a failed request onto React Hook Form (INV-06, INV-07): each server field error is set on
 * its field (the first one gets focus), anything left over is set on `root.server` and returned
 * as `message` for a toast. The server stays the authority even when the form validated.
 */
export function applyServerErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  options: ApplyServerErrorsOptions<T> = {},
): ApplyServerErrorsResult {
  const problem = normaliseError(error);
  const allowed = options.fields ? new Set<string>(options.fields) : null;
  const appliedFields: string[] = [];
  const leftover: string[] = [];

  const setFieldError = (path: string, message: string) => {
    setError(path as FieldPath<T>, { type: "server", message }, { shouldFocus: appliedFields.length === 0 });
    appliedFields.push(path);
  };

  for (const fieldError of problem.fieldErrors) {
    const path = toFieldPath(fieldError.field);
    if (!allowed || allowed.has(path)) setFieldError(path, fieldError.message);
    else leftover.push(fieldError.message);
  }

  const codeField = options.codeFields?.[problem.code];
  if (problem.fieldErrors.length === 0 && codeField) {
    setFieldError(codeField, problem.detail || problem.title);
  }

  let message: string | null = null;
  if (appliedFields.length === 0) {
    message = problem.detail || problem.title;
  } else if (leftover.length > 0) {
    message = leftover.join(" ");
  }
  if (message) setError("root.server", { type: problem.code, message });

  return { problem, appliedFields, message };
}
