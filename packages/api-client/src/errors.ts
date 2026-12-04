import { ProblemDetails, type FieldError } from "@mine360/schemas";
import { isAxiosError } from "axios";
import type { z } from "zod";

/** Codes produced on the client when there is no Problem Details body from the server. */
export const CLIENT_ERROR_CODES = {
  network: "NETWORK_ERROR",
  timeout: "TIMEOUT",
  cancelled: "CANCELLED",
  unknown: "UNKNOWN_ERROR",
} as const;

const STATUS_CODES: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  422: "VALIDATION_ERROR",
  429: "RATE_LIMITED",
};

export interface ProblemErrorInit {
  status: number;
  code: string;
  title: string;
  detail?: string;
  type?: string;
  fieldErrors?: FieldError[];
  cause?: unknown;
}

/**
 * Every failed API call rejects with a ProblemError (RFC 9457 shape). status 0 means the server
 * was not reached (offline, timeout): the UI shows "Not saved" with Retry (INV-23).
 */
export class ProblemError extends Error {
  override readonly name = "ProblemError";
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly type: string;
  readonly fieldErrors: FieldError[];

  constructor(init: ProblemErrorInit) {
    super(init.detail || init.title, { cause: init.cause });
    this.status = init.status;
    this.code = init.code;
    this.title = init.title;
    this.detail = init.detail ?? "";
    this.type = init.type ?? "about:blank";
    this.fieldErrors = init.fieldErrors ?? [];
  }

  /** The request never got an answer from the server. */
  get isNetworkError(): boolean {
    return this.status === 0;
  }

  /** Safe to retry with the same Idempotency-Key: no answer, or a server-side failure. */
  get isRetryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

export function isProblemError(error: unknown): error is ProblemError {
  return error instanceof ProblemError;
}

/** A response did not match its Zod schema: the backend and the contract have drifted. */
export class ResponseValidationError extends Error {
  override readonly name = "ResponseValidationError";
  readonly endpoint: string;
  readonly issues: z.core.$ZodIssue[];

  constructor(endpoint: string, issues: z.core.$ZodIssue[]) {
    const first = issues[0];
    const where = first ? ` at "${first.path.join(".") || "(root)"}": ${first.message}` : "";
    super(`Response from ${endpoint} does not match the API contract${where}`);
    this.endpoint = endpoint;
    this.issues = issues;
  }
}

/** Converts anything thrown by the HTTP layer into a ProblemError. */
export function normaliseError(error: unknown): ProblemError {
  if (error instanceof ProblemError) return error;

  if (isAxiosError(error)) {
    const response = error.response;
    if (response) {
      const problem = ProblemDetails.safeParse(response.data);
      if (problem.success) {
        return new ProblemError({
          status: problem.data.status,
          code: problem.data.code,
          title: problem.data.title,
          detail: problem.data.detail,
          type: problem.data.type,
          fieldErrors: problem.data.errors ?? [],
          cause: error,
        });
      }
      const status = response.status;
      return new ProblemError({
        status,
        code: STATUS_CODES[status] ?? (status >= 500 ? "SERVER_ERROR" : `HTTP_${status}`),
        title: response.statusText || (status >= 500 ? "The server had a problem" : "Request failed"),
        cause: error,
      });
    }
    if (error.code === "ERR_CANCELED") {
      return new ProblemError({ status: 0, code: CLIENT_ERROR_CODES.cancelled, title: "Request cancelled", cause: error });
    }
    if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
      return new ProblemError({
        status: 0,
        code: CLIENT_ERROR_CODES.timeout,
        title: "The server took too long to answer",
        cause: error,
      });
    }
    return new ProblemError({
      status: 0,
      code: CLIENT_ERROR_CODES.network,
      title: "No connection to the server",
      cause: error,
    });
  }

  return new ProblemError({
    status: 0,
    code: CLIENT_ERROR_CODES.unknown,
    title: "Something went wrong",
    detail: error instanceof Error ? error.message : undefined,
    cause: error,
  });
}

export interface ProblemMessage {
  title: string;
  detail: string;
  /** The action may succeed if retried with the same Idempotency-Key. */
  retryable: boolean;
}

/**
 * Plain-language wording for a failed call, shared by every screen (INV-20: the server is the
 * authority, so 403s are explained rather than hidden).
 */
export function problemMessage(error: unknown): ProblemMessage {
  const problem = normaliseError(error);
  switch (problem.code) {
    case "SECTION_FORBIDDEN":
      return {
        title: "Outside your sections",
        detail: `${problem.detail || "This belongs to another section."} Ask that section's supervisor or the Project Manager.`,
        retryable: false,
      };
    case "FORBIDDEN":
      return {
        title: "Your role cannot do this",
        detail: problem.detail || "Ask the Project Manager if you need this.",
        retryable: false,
      };
    case "UNAUTHENTICATED":
      return { title: "Please sign in again", detail: problem.detail || "Your session has ended.", retryable: false };
    case CLIENT_ERROR_CODES.network:
      return { title: "No connection", detail: "Nothing was saved. Retry when you have signal.", retryable: true };
    case CLIENT_ERROR_CODES.timeout:
      return { title: "The server took too long", detail: "It may not have been saved. Retry: it will not be saved twice.", retryable: true };
    default:
      return { title: problem.title, detail: problem.detail, retryable: problem.isRetryable };
  }
}
