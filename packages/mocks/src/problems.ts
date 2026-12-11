import type { FieldError, ProblemDetails } from "@mine360/schemas";
import type { z } from "zod";

/** Default HTTP status per error code. */
const STATUS_BY_CODE: Record<string, number> = {
  BOOKING_CONFLICT: 409,
  SEQUENCE_VIOLATION: 409,
  TANK_MISMATCH: 422,
  ORE_GRADE_REQUIRED: 422,
  FUEL_BEYOND_PLAN: 422,
  APPROVAL_ALREADY_GIVEN: 409,
  EXCHANGE_RATE_MISSING: 422,
  // CONTRACT-PROPOSAL (CQ-81)
  SPLIT_PURCHASE: 409,
  SECTION_FORBIDDEN: 403,
  MEASUREMENT_REQUIRED_OR_REASON: 422,
  IDEMPOTENCY_KEY_REUSED: 422,
  VALIDATION_ERROR: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  // CONTRACT-PROPOSAL (CQ-43)
  VERSION_CONFLICT: 409,
};

const TITLE_BY_CODE: Record<string, string> = {
  BOOKING_CONFLICT: "Already booked",
  SEQUENCE_VIOLATION: "Not allowed at this stage",
  TANK_MISMATCH: "Tank size does not match the machine register",
  ORE_GRADE_REQUIRED: "Ore grading needed first",
  FUEL_BEYOND_PLAN: "Beyond the day's fuel plan",
  APPROVAL_ALREADY_GIVEN: "Already approved by you",
  EXCHANGE_RATE_MISSING: "Exchange rate not recorded",
  SPLIT_PURCHASE: "One purchase is not split",
  SECTION_FORBIDDEN: "Outside your sections",
  MEASUREMENT_REQUIRED_OR_REASON: "Measurement or reason required",
  IDEMPOTENCY_KEY_REUSED: "Idempotency key already used",
  VALIDATION_ERROR: "Some fields are not valid",
  UNAUTHENTICATED: "Please sign in",
  FORBIDDEN: "Not allowed",
  NOT_FOUND: "Not found",
  VERSION_CONFLICT: "Changed by someone else",
};

/**
 * Thrown inside a mock handler to answer with RFC 9457 Problem Details. The route wrapper
 * (route.ts) turns it into the HTTP response.
 */
export class MockProblem extends Error {
  readonly problem: ProblemDetails;

  constructor(code: string, detail: string, errors?: FieldError[], status?: number) {
    super(detail);
    this.name = "MockProblem";
    this.problem = {
      type: `https://mine360.app/errors/${code.toLowerCase().replace(/_/g, "-")}`,
      title: TITLE_BY_CODE[code] ?? "Request failed",
      status: status ?? STATUS_BY_CODE[code] ?? 400,
      code,
      detail,
      ...(errors && errors.length > 0 ? { errors } : {}),
    };
  }
}

export function problem(code: string, detail: string, errors?: FieldError[], status?: number): MockProblem {
  return new MockProblem(code, detail, errors, status);
}

export function notFound(what: string): MockProblem {
  return problem("NOT_FOUND", `${what} was not found`);
}

/** Converts Zod issues to Problem Details field errors ("support_equipment_ids[1]" style). */
export function zodFieldErrors(issues: readonly z.core.$ZodIssue[]): FieldError[] {
  return issues.map((issue) => ({
    field: issue.path
      .map((part, index) => (typeof part === "number" ? `[${part}]` : `${index === 0 ? "" : "."}${String(part)}`))
      .join(""),
    message: issue.message,
  }));
}

/** Parses a request body, answering 422 VALIDATION_ERROR with field errors on failure. */
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  throw problem("VALIDATION_ERROR", "Check the highlighted fields.", zodFieldErrors(result.error.issues));
}
