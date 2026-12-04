import type { Permission } from "@mine360/schemas";
import { delay } from "msw";
import { http, HttpResponse, type HttpHandler } from "msw/http";
import { permissionsFor, verifyToken } from "./auth";
import type { MockRuntime } from "./context";
import { MockProblem, problem } from "./problems";
import type { AuthedUser, MockContext } from "./types";

export interface MockBehaviour {
  /** Base URL of the REST API, e.g. "http://localhost:8000/api/v1" or "/api/v1". */
  baseUrl: string;
  /** Extra latency for every request (VITE_MOCK_DELAY_MS). */
  delayMs: number;
  /** Fail a share of mutating requests with a network error (VITE_MOCK_FLAKY). */
  flaky: boolean;
  /** Share of mutating requests that fail when flaky (default 0.05). */
  flakyRate: number;
  /** Random source in [0, 1); injectable for tests. */
  random: () => number;
}

type Method = "get" | "post" | "put" | "patch" | "delete";
const MUTATING = new Set<Method>(["post", "put", "patch", "delete"]);

export interface Reply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface RouteRequest {
  request: Request;
  url: URL;
  params: Record<string, string>;
  body: unknown;
  ctx: MockContext;
  cookies: Record<string, string>;
}

export interface AuthedRouteRequest extends RouteRequest {
  user: AuthedUser;
}

interface RouteOptions {
  /** The caller needs at least one of these (403 FORBIDDEN otherwise, INV-20). */
  permission?: Permission | readonly Permission[];
  /** Require and honour Idempotency-Key (default: true for mutating methods). */
  idempotent?: boolean;
}

export const ok = (body: unknown): Reply => ({ status: 200, body });
export const created = (body: unknown): Reply => ({ status: 201, body });
export const noContent = (): Reply => ({ status: 204 });

const PROBLEM_HEADERS = { "Content-Type": "application/problem+json" };

function problemResponse(error: MockProblem): Response {
  return HttpResponse.json(error.problem, { status: error.problem.status, headers: PROBLEM_HEADERS });
}

function replyResponse(reply: Reply | Response): Response {
  if (reply instanceof Response) return reply;
  const status = reply.status ?? 200;
  if (status === 204 || reply.body === undefined) return new HttpResponse(null, { status, headers: reply.headers });
  return HttpResponse.json(reply.body as never, { status, headers: reply.headers });
}

/** Key order–independent JSON, so `{a,b}` and `{b,a}` count as the same body. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object" && !(value instanceof Blob)) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  if (value instanceof Blob) return JSON.stringify(`blob:${value.type}:${value.size}`);
  return JSON.stringify(value ?? null);
}

async function readBody(request: Request): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await request.formData();
    const out: Record<string, unknown> = {};
    form.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  const text = await request.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw problem("VALIDATION_ERROR", "The request body is not valid JSON.");
  }
}

function authenticate(request: Request, runtime: MockRuntime): AuthedUser {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const personId = token ? verifyToken(token, "access", runtime.clock()) : null;
  const person = personId ? runtime.db().people.find((p) => p.id === personId && p.login && p.active !== false) : undefined;
  if (!person) throw problem("UNAUTHENTICATED", "Your session has ended. Please sign in again.");
  return { person, permissions: permissionsFor(runtime.db(), person.role) };
}

/** "/deployments/{id}/start" matches "/api/v1/deployments/dep_1/start" (the API base is ignored). */
function matchesPath(pattern: string, pathname: string): boolean {
  const want = pattern.split("/").filter(Boolean);
  const have = pathname.split("/").filter(Boolean).slice(-want.length);
  return have.length === want.length && want.every((part, i) => (part.startsWith("{") && part.endsWith("}")) || part === have[i]);
}

/** Builds MSW handlers that share the mock behaviour: latency, flakiness, auth and idempotency. */
export function createRouter(runtime: MockRuntime, behaviour: MockBehaviour) {
  const url = (path: string) => `${behaviour.baseUrl.replace(/\/+$/, "")}${path}`;

  function build(
    method: Method,
    path: string,
    options: RouteOptions & { auth: boolean },
    handler: (req: AuthedRouteRequest) => Reply | Response | Promise<Reply | Response>,
  ): HttpHandler {
    const mutating = MUTATING.has(method);
    const idempotent = options.idempotent ?? (mutating && options.auth);

    return http[method](url(path), async ({ request, params, cookies }) => {
      if (behaviour.delayMs > 0) await delay(behaviour.delayMs);

      // VITE_MOCK_FLAKY: half the failures lose the request, half lose the response after the
      // change was applied — a retry with the same Idempotency-Key must then replay (INV-09).
      const failure = mutating && behaviour.flaky && behaviour.random() < behaviour.flakyRate;
      const loseResponse = failure && behaviour.random() < 0.5;
      if (failure && !loseResponse) return HttpResponse.error();

      // A queued deliberate failure for this request (MockApi.failNext).
      const pathname = new URL(request.url).pathname;
      const faultIndex = runtime.faults.findIndex((f) => f.method.toLowerCase() === method && matchesPath(f.path, pathname));
      const fault = faultIndex >= 0 ? runtime.faults.splice(faultIndex, 1)[0] : undefined;
      if (fault?.mode === "server-error") {
        return problemResponse(new MockProblem("SERVICE_UNAVAILABLE", "The server is busy. Try again.", undefined, 503));
      }

      try {
        // Scripted simulated cameras catch up with the clock before any request is answered.
        if (runtime.simulate()) runtime.persist();
        const user = options.auth ? authenticate(request, runtime) : (null as unknown as AuthedUser);
        if (options.permission && options.auth) {
          const needed = typeof options.permission === "string" ? [options.permission] : options.permission;
          if (!needed.some((p) => user.permissions.includes(p))) {
            throw problem("FORBIDDEN", "Your role does not allow this action.");
          }
        }

        const body = await readBody(request);
        let storeKey: string | null = null;
        let fingerprint = "";
        if (idempotent) {
          const key = request.headers.get("idempotency-key");
          if (!key) {
            throw problem("VALIDATION_ERROR", "Every change must send an Idempotency-Key header.", undefined, 400);
          }
          storeKey = `${user.person.id} ${key}`;
          fingerprint = `${method.toUpperCase()} ${new URL(request.url).pathname} ${canonical(body)}`;
          const stored = runtime.idempotency.get(storeKey);
          if (stored) {
            if (stored.fingerprint !== fingerprint) {
              throw problem(
                "IDEMPOTENCY_KEY_REUSED",
                "This Idempotency-Key was already used for a different request. Create a new key for a new submission.",
              );
            }
            const replay = replyResponse({ status: stored.status, body: stored.body, headers: { "Idempotent-Replayed": "true" } });
            return loseResponse ? HttpResponse.error() : replay;
          }
        }

        const result = await handler({
          request,
          url: new URL(request.url),
          params: params as Record<string, string>,
          body,
          ctx: runtime,
          cookies,
          user,
        });

        // Only successful responses are stored: a rejected submission can be corrected and resent.
        if (storeKey && !(result instanceof Response)) {
          const status = result.status ?? 200;
          if (status >= 200 && status < 300) {
            runtime.idempotency.set(storeKey, { fingerprint, status, body: result.body });
          }
        }
        if (mutating) runtime.persist();
        if (loseResponse || fault?.mode === "lose-response") return HttpResponse.error();
        return replyResponse(result);
      } catch (error) {
        if (error instanceof MockProblem) return problemResponse(error);
        throw error;
      }
    });
  }

  const authed =
    (method: Method) =>
    (path: string, options: RouteOptions, handler: (req: AuthedRouteRequest) => Reply | Response | Promise<Reply | Response>) =>
      build(method, path, { ...options, auth: true }, handler);

  const open =
    (method: Method) =>
    (path: string, handler: (req: RouteRequest) => Reply | Response | Promise<Reply | Response>) =>
      build(method, path, { auth: false, idempotent: false }, handler);

  return {
    url,
    get: authed("get"),
    post: authed("post"),
    put: authed("put"),
    patch: authed("patch"),
    delete: authed("delete"),
    /** Unauthenticated route (login, refresh, logout). */
    publicPost: open("post"),
    /** Everything else under the API base answers 404 Problem Details, never the real network. */
    fallback: (): HttpHandler =>
      http.all(url("/*"), ({ request }) =>
        problemResponse(problem("NOT_FOUND", `No mock for ${request.method} ${new URL(request.url).pathname}`)),
      ),
  };
}

export type Router = ReturnType<typeof createRouter>;
