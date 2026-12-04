import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";
import { createMockApi, type MockApiOptions } from "../server";

export const BASE = "http://mock.test/api/v1";

/** 19:00 in Harare on the seed day: every seeded event is in the past. */
export const FIXED_NOW = "2026-11-26T17:00:00.000Z";
export const at = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00+02:00`).toISOString();

export interface CallOptions {
  token?: string;
  body?: unknown;
  /** Idempotency-Key; a fresh one is created for every mutating call unless given (null = none). */
  key?: string | null;
  headers?: Record<string, string>;
}

export interface CallResult<T = unknown> {
  status: number;
  body: T;
  headers: Headers;
}

let keyCounter = 0;
export const newKey = () => `test-key-${Date.now()}-${(keyCounter += 1)}`;

/**
 * Starts an MSW node server with a fresh mock API for the current test file and resets the
 * seed after every test.
 */
export function useMockApi(options: MockApiOptions = {}) {
  const clock = { now: new Date(FIXED_NOW) };
  const api = createMockApi({ baseUrl: BASE, clock: () => clock.now, ...options });
  const server = setupServer(...api.handlers);

  beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
  afterEach(() => {
    api.reset();
    clock.now = new Date(FIXED_NOW);
  });
  afterAll(() => server.close());

  async function call<T = Record<string, unknown>>(method: string, path: string, options: CallOptions = {}): Promise<CallResult<T>> {
    const headers: Record<string, string> = { ...options.headers };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    const mutating = method !== "GET";
    const key = options.key === undefined ? (mutating ? newKey() : null) : options.key;
    if (key) headers["Idempotency-Key"] = key;
    let body: BodyInit | undefined;
    if (options.body instanceof FormData) body = options.body;
    else if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(`${BASE}${path}`, { method, headers, body });
    const text = await response.text();
    const type = response.headers.get("content-type") ?? "";
    const parsed = text && type.includes("json") ? (JSON.parse(text) as T) : (text as T);
    return { status: response.status, body: parsed, headers: response.headers };
  }

  const tokens = new Map<string, string>();
  /** Signs in a demo user by alias (boss, pm, supervisor, employee, storekeeper, cashier, admin). */
  async function login(alias: string): Promise<string> {
    const cached = tokens.get(`${alias}@${clock.now.toISOString()}`);
    if (cached) return cached;
    const result = await call<{ access_token: string }>("POST", "/auth/login", {
      body: { phone_or_email: alias, password: "demo" },
    });
    if (result.status !== 200) throw new Error(`Login failed for ${alias}: ${result.status}`);
    tokens.set(`${alias}@${clock.now.toISOString()}`, result.body.access_token);
    return result.body.access_token;
  }

  return { api, server, clock, call, login };
}
