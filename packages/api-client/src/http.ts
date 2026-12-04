import { RefreshResponse } from "@mine360/schemas";
import axios, { AxiosHeaders, type AxiosInstance, type AxiosRequestConfig, type InternalAxiosRequestConfig } from "axios";
import type { z } from "zod";
import { getApiClientConfig } from "./config";
import { normaliseError, ResponseValidationError } from "./errors";
import { IDEMPOTENCY_HEADER, newIdempotencyKey } from "./idempotency";
import { expireSession, getAccessToken, setAccessToken } from "./session";

declare module "axios" {
  interface AxiosRequestConfig {
    /** Do not try a token refresh on 401 (login and refresh calls themselves). */
    skipAuthRefresh?: boolean;
    /** Set once the request has been retried after a refresh. */
    _retriedAfterRefresh?: boolean;
  }
}

const MUTATING_METHODS = new Set(["post", "put", "patch", "delete"]);

/** Options every endpoint function accepts. */
export interface RequestOptions {
  /** Reuse this key on every retry of the same submission (INV-09). Created when omitted. */
  idempotencyKey?: string;
  signal?: AbortSignal;
}

function withAuthHeaders(config: InternalAxiosRequestConfig): InternalAxiosRequestConfig {
  const settings = getApiClientConfig();
  config.baseURL ??= settings.baseURL;
  config.timeout ||= settings.timeoutMs;

  const headers = AxiosHeaders.from(config.headers);
  const token = getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  else headers.delete("Authorization");
  headers.set("X-Client-App", settings.clientApp);

  // Every mutating request carries an idempotency key. A key passed by the caller is never
  // replaced: retries of one submission must send the same key (INV-09).
  const method = (config.method ?? "get").toLowerCase();
  if (MUTATING_METHODS.has(method) && !headers.has(IDEMPOTENCY_HEADER)) {
    headers.set(IDEMPOTENCY_HEADER, newIdempotencyKey());
  }
  config.headers = headers;
  return config;
}

/**
 * A download (responseType "blob") receives its error body as a Blob too. Reads a JSON Problem
 * Details body back into `response.data` so its detail and field errors reach the user.
 */
async function readBlobProblem(error: unknown): Promise<void> {
  if (!axios.isAxiosError(error) || !error.response) return;
  const data: unknown = error.response.data;
  if (typeof Blob === "undefined" || !(data instanceof Blob) || !/json/.test(data.type)) return;
  try {
    error.response.data = JSON.parse(await data.text()) as unknown;
  } catch {
    // Not JSON after all: the generic message for the status is used.
  }
}

/**
 * Creates an axios instance with the Mine360 interceptors. The app uses the shared `api`
 * instance below; tests may create their own.
 */
export function createHttpClient(): AxiosInstance {
  const instance = axios.create({ withCredentials: true });
  let refreshing: Promise<string> | null = null;

  async function refresh(): Promise<string> {
    const response = await instance.post("/auth/refresh", undefined, { skipAuthRefresh: true });
    const { access_token } = parseResponse(RefreshResponse, response.data, "POST /auth/refresh");
    setAccessToken(access_token);
    return access_token;
  }

  /** Single-flight: concurrent 401s share one refresh request. */
  function refreshOnce(): Promise<string> {
    refreshing ??= refresh().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  instance.interceptors.request.use(withAuthHeaders);
  instance.interceptors.response.use(undefined, async (error: unknown) => {
    await readBlobProblem(error);
    if (!axios.isAxiosError(error) || error.response?.status !== 401 || !error.config) {
      throw normaliseError(error);
    }
    const original = error.config;
    if (original.skipAuthRefresh) throw normaliseError(error);
    if (original._retriedAfterRefresh) {
      // Still unauthorised with a fresh token: the session is over.
      expireSession();
      throw normaliseError(error);
    }
    original._retriedAfterRefresh = true;
    try {
      await refreshOnce();
    } catch (refreshError) {
      const problem = normaliseError(refreshError);
      // No answer (no signal, timeout, 5xx) is not the end of the session: report the network
      // problem so the caller retries later. Only a refused refresh signs the user out.
      if (problem.isRetryable) throw problem;
      expireSession();
      throw normaliseError(error);
    }
    // Same config, so the same Idempotency-Key; the request interceptor adds the new token.
    return instance.request(original);
  });

  Object.assign(instance, { refreshSession: refreshOnce });
  return instance;
}

export type HttpClient = AxiosInstance & { refreshSession: () => Promise<string> };

/** The single configured axios instance used by every endpoint function. */
export const api = createHttpClient() as HttpClient;

/**
 * Exchanges the refresh cookie for a new access token (single-flight). Used on app load and by
 * the 401 interceptor.
 */
export function refreshSession(): Promise<string> {
  return api.refreshSession();
}

/** Validates a response body against its schema: throws in strict mode, logs otherwise. */
export function parseResponse<S extends z.ZodType>(schema: S, data: unknown, endpoint: string): z.infer<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const error = new ResponseValidationError(endpoint, result.error.issues);
  if (getApiClientConfig().strictResponses) throw error;
  console.error(`[api-client] ${error.message}`, result.error.issues);
  return data as z.infer<S>;
}

export function requestConfig(options?: RequestOptions): AxiosRequestConfig {
  const headers: Record<string, string> = {};
  if (options?.idempotencyKey) headers[IDEMPOTENCY_HEADER] = options.idempotencyKey;
  return { headers, signal: options?.signal };
}

/** Performs a request and parses the response with its schema. `endpoint` names it in errors. */
export async function call<S extends z.ZodType>(
  endpoint: string,
  schema: S,
  config: AxiosRequestConfig,
  client: AxiosInstance = api,
): Promise<z.infer<S>> {
  const response = await client.request(config);
  return parseResponse(schema, response.data, endpoint);
}

/** Encodes one path segment. */
export function seg(value: string): string {
  return encodeURIComponent(value);
}
