import { HttpResponse, http } from "msw/http";
import { describe, expect, it, vi } from "vitest";
import { api } from "./http";
import { IDEMPOTENCY_HEADER } from "./idempotency";
import { getAccessToken, onSessionExpired, setAccessToken } from "./session";
import { downloadEquipmentReport } from "./endpoints/equipment";
import { ProblemError } from "./errors";
import { server, url } from "./test/server";

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Records the headers of every request to `path`. */
function captureHeaders(method: "get" | "post", path: string) {
  const seen: Headers[] = [];
  server.use(
    http[method](url(path), ({ request }) => {
      seen.push(request.headers);
      return HttpResponse.json({ ok: true });
    }),
  );
  return seen;
}

describe("request interceptor", () => {
  it("adds a uuid v7 Idempotency-Key to mutating requests that have none", async () => {
    const seen = captureHeaders("post", "/things");
    await api.post("/things", { a: 1 });
    expect(seen[0]?.get(IDEMPOTENCY_HEADER)).toMatch(UUID_V7);
  });

  it("keeps the caller's Idempotency-Key unchanged (INV-09)", async () => {
    const seen = captureHeaders("post", "/things");
    await api.post("/things", { a: 1 }, { headers: { [IDEMPOTENCY_HEADER]: "caller-key-123" } });
    await api.post("/things", { a: 1 }, { headers: { "idempotency-key": "lowercase-key" } });
    expect(seen[0]?.get(IDEMPOTENCY_HEADER)).toBe("caller-key-123");
    expect(seen[1]?.get(IDEMPOTENCY_HEADER)).toBe("lowercase-key");
  });

  it("creates a different key for each un-keyed request", async () => {
    const seen = captureHeaders("post", "/things");
    await api.post("/things", {});
    await api.post("/things", {});
    expect(seen[0]?.get(IDEMPOTENCY_HEADER)).not.toBe(seen[1]?.get(IDEMPOTENCY_HEADER));
  });

  it("does not add an Idempotency-Key to GET requests", async () => {
    const seen = captureHeaders("get", "/things");
    await api.get("/things");
    expect(seen[0]?.has(IDEMPOTENCY_HEADER)).toBe(false);
  });

  it("sends the bearer token and X-Client-App", async () => {
    const seen = captureHeaders("get", "/things");
    setAccessToken("token-abc");
    await api.get("/things");
    expect(seen[0]?.get("Authorization")).toBe("Bearer token-abc");
    expect(seen[0]?.get("X-Client-App")).toBe("test-app");
  });

  it("sends no Authorization header when signed out", async () => {
    const seen = captureHeaders("get", "/things");
    await api.get("/things");
    expect(seen[0]?.has("Authorization")).toBe(false);
  });
});

describe("401 handling", () => {
  it("refreshes once for concurrent 401s, then retries each request once with the new token", async () => {
    setAccessToken("expired");
    let refreshCalls = 0;
    const retried: { auth: string | null; key: string | null }[] = [];
    server.use(
      http.post(url("/auth/refresh"), async () => {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return HttpResponse.json({ access_token: "fresh" });
      }),
      http.post(url("/deployments/:id/depart"), ({ request }) => {
        if (request.headers.get("Authorization") !== "Bearer fresh") {
          return HttpResponse.json({}, { status: 401 });
        }
        retried.push({ auth: request.headers.get("Authorization"), key: request.headers.get(IDEMPOTENCY_HEADER) });
        return HttpResponse.json({ ok: true });
      }),
    );

    const [a, b] = await Promise.all([
      api.post("/deployments/d1/depart", {}, { headers: { [IDEMPOTENCY_HEADER]: "key-a" } }),
      api.post("/deployments/d2/depart", {}, { headers: { [IDEMPOTENCY_HEADER]: "key-b" } }),
    ]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(refreshCalls).toBe(1);
    expect(getAccessToken()).toBe("fresh");
    // The retry is the same submission: same Idempotency-Key, new token.
    expect(retried.map((r) => r.key).sort()).toEqual(["key-a", "key-b"]);
    expect(retried.every((r) => r.auth === "Bearer fresh")).toBe(true);
  });

  it("signs out when the refresh fails", async () => {
    setAccessToken("expired");
    const expired = vi.fn();
    const unsubscribe = onSessionExpired(expired);
    server.use(
      http.post(url("/auth/refresh"), () => HttpResponse.json({}, { status: 401 })),
      http.get(url("/me"), () => HttpResponse.json({}, { status: 401 })),
    );

    const error = await api.get("/me").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProblemError);
    expect((error as ProblemError).status).toBe(401);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
    unsubscribe();
  });

  it("keeps the session when the refresh gets no answer (no signal), and reports a retryable error", async () => {
    setAccessToken("expired");
    const expired = vi.fn();
    const unsubscribe = onSessionExpired(expired);
    server.use(
      http.post(url("/auth/refresh"), () => HttpResponse.error()),
      http.get(url("/me"), () => HttpResponse.json({}, { status: 401 })),
    );

    const error = await api.get("/me").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProblemError);
    expect((error as ProblemError).isRetryable).toBe(true);
    expect(expired).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("signs out when the retried request is still unauthorised", async () => {
    setAccessToken("expired");
    const expired = vi.fn();
    const unsubscribe = onSessionExpired(expired);
    let meCalls = 0;
    server.use(
      http.post(url("/auth/refresh"), () => HttpResponse.json({ access_token: "fresh" })),
      http.get(url("/me"), () => {
        meCalls += 1;
        return HttpResponse.json({}, { status: 401 });
      }),
    );

    await expect(api.get("/me")).rejects.toMatchObject({ status: 401 });
    expect(meCalls).toBe(2); // original + exactly one retry
    expect(expired).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("never refreshes for a failed login", async () => {
    const refresh = vi.fn(() => HttpResponse.json({ access_token: "x" }));
    server.use(
      http.post(url("/auth/refresh"), refresh),
      http.post(url("/auth/login"), () =>
        HttpResponse.json(
          { type: "about:blank", title: "Wrong phone, email or password", status: 401, code: "UNAUTHENTICATED", detail: "" },
          { status: 401 },
        ),
      ),
    );

    await expect(api.post("/auth/login", {}, { skipAuthRefresh: true })).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
    });
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("error bodies of downloads", () => {
  it("reads Problem Details from a blob error body (e.g. a refused CSV export)", async () => {
    server.use(
      http.get(url("/reports/equipment"), () =>
        HttpResponse.json(
          { type: "about:blank", title: "Forbidden", status: 403, code: "FORBIDDEN", detail: "Exports are switched off for your role." },
          { status: 403, headers: { "Content-Type": "application/problem+json" } },
        ),
      ),
    );
    const error = await downloadEquipmentReport({ format: "csv" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProblemError);
    expect(error).toMatchObject({ status: 403, code: "FORBIDDEN", detail: "Exports are switched off for your role." });
  });
});
