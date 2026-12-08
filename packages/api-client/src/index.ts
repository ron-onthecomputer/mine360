// @mine360/api-client — the only way the apps talk to the Mine360 API (claude.md §4).
export {
  configureApiClient,
  getApiClientConfig,
  type ApiClientConfig,
  type PositionsSocket,
  type PositionsSocketFactory,
} from "./config";
export { getAccessToken, setAccessToken, onSessionExpired, expireSession } from "./session";
export {
  ProblemError,
  ResponseValidationError,
  normaliseError,
  isProblemError,
  problemMessage,
  type ProblemMessage,
  CLIENT_ERROR_CODES,
  type ProblemErrorInit,
} from "./errors";
export { IDEMPOTENCY_HEADER, newIdempotencyKey, resolveIdempotencyKey } from "./idempotency";
export {
  api,
  createHttpClient,
  refreshSession,
  parseResponse,
  type HttpClient,
  type RequestOptions,
} from "./http";
export * from "./endpoints";
export { queryKeys } from "./query-keys";
export * from "./hooks";
export { applyServerErrors, toFieldPath, type ApplyServerErrorsOptions, type ApplyServerErrorsResult } from "./forms";
export { useIdempotentSubmit, stableStringify, type IdempotentSubmit, type SubmitState } from "./use-idempotent-submit";
export { useActionSubmit, type ActionSubmitOptions } from "./use-action-submit";
