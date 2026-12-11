import { CashRequest, LoginResponse, Paginated, Receipt, RefreshResponse, ROLES } from "@mine360/schemas";
import { beforeAll, describe, expect, it } from "vitest";
import { REFRESH_COOKIE } from "./auth";
import { SEED_IDS } from "./seed";
import { createMockApi } from "./server";
import { at, BASE, FIXED_NOW, useMockApi } from "./test/harness";

const { api, call, clock, login, server } = useMockApi();

describe("demo login", () => {
  it("signs in one user per role with password demo and a JWT-shaped token", async () => {
    const roles = [];
    for (const alias of ["boss", "manager", "farai", "employee", "storekeeper", "cashier", "guard", "cook", "admin"]) {
      const res = await call("POST", "/auth/login", { body: { phone_or_email: alias, password: "demo" } });
      const body = LoginResponse.parse(res.body);
      expect(body.access_token.split(".")).toHaveLength(3);
      roles.push(body.me.role);
    }
    // ADD-37: two Site managers (manager, farai) sign in; every role is covered.
    expect([...new Set(roles)].sort()).toEqual([...ROLES].sort());
  });

  it("accepts email or phone, and rejects a wrong password", async () => {
    const byEmail = await call("POST", "/auth/login", { body: { phone_or_email: "MANAGER@riverbed.example", password: "demo" } });
    expect(LoginResponse.parse(byEmail.body).me.name).toBe("Tatenda Moyo");
    const byPhone = await call("POST", "/auth/login", { body: { phone_or_email: "+263 77 100 0003", password: "demo" } });
    expect(LoginResponse.parse(byPhone.body).me).toMatchObject({ name: "Farai Ncube", role: "site_manager" });
    const wrong = await call("POST", "/auth/login", { body: { phone_or_email: "manager", password: "nope" } });
    expect(wrong.status).toBe(401);
  });

  it("expires access tokens after 10 minutes and refreshes them from the cookie", async () => {
    const res = await call("POST", "/auth/login", { body: { phone_or_email: "farai", password: "demo" } });
    const token = LoginResponse.parse(res.body).access_token;
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect(cookie.startsWith(`${REFRESH_COOKIE}=`)).toBe(true);

    clock.now = new Date(Date.parse(FIXED_NOW) + 11 * 60_000);
    expect((await call("GET", "/me", { token })).status).toBe(401);
    const refreshed = await call("POST", "/auth/refresh", { headers: { Cookie: cookie } });
    expect(refreshed.status).toBe(200);
    const fresh = RefreshResponse.parse(refreshed.body).access_token;
    expect((await call("GET", "/me", { token: fresh })).status).toBe(200);
    expect((await call("POST", "/auth/refresh")).status).toBe(401);
  });
});

describe("reset", () => {
  it("restores the seed", async () => {
    const token = await login("farai");
    await call("POST", `/deployments/${SEED_IDS.releasedDeployment}/cancel`, { token, body: { reason: "Rain" } });
    expect(api.runtime.db().deployments.find((d) => d.id === SEED_IDS.releasedDeployment)?.status).toBe("cancelled");
    api.reset();
    expect(api.runtime.db().deployments.find((d) => d.id === SEED_IDS.releasedDeployment)?.status).toBe("released");
  });
});

describe("cash flow keeps every state distinct (INV-17)", () => {
  it("request → approve → release → receipt → verify → return balance", async () => {
    const supervisor = await login("farai");
    const pm = await login("boss"); // ADD-39: no "Other" budget this week, so the Boss approves
    const cashier = await login("cashier");
    const createdRes = await call("POST", "/cash-requests", {
      token: supervisor,
      body: { section_id: SEED_IDS.sectionNorth, purpose: "Grease", amount: { amount: "50.00", currency: "USD" }, category: "other" },
    });
    const id = CashRequest.parse(createdRes.body).id;
    expect((await call("POST", `/cash-requests/${id}/release`, { token: cashier, body: {} })).status).toBe(409);
    expect((await call("POST", `/cash-requests/${id}/approve`, { token: pm, body: {} })).status).toBe(200);
    const released = CashRequest.parse((await call("POST", `/cash-requests/${id}/release`, { token: cashier, body: {} })).body);
    expect(released).toMatchObject({ state: "released", unexplained: { amount: "50.00" } });

    const form = new FormData();
    form.append("file", new Blob(["fake jpeg"], { type: "image/jpeg" }), "receipt.jpg");
    form.append("amount", "42.50");
    form.append("currency", "USD");
    const upload = await call("POST", `/cash-requests/${id}/receipts`, { token: supervisor, body: form });
    expect(upload.status).toBe(201);
    const receipt = Receipt.parse(upload.body);
    expect(receipt.file_url.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect((await call("POST", `/receipts/${receipt.id}/verify`, { token: cashier, body: { compared: true } })).status).toBe(200);

    const tooMuch = await call("POST", `/cash-requests/${id}/return-balance`, {
      token: cashier,
      body: { amount: { amount: "10.00", currency: "USD" } },
    });
    expect(tooMuch.status).toBe(422);
    const done = CashRequest.parse(
      (await call("POST", `/cash-requests/${id}/return-balance`, { token: cashier, body: { amount: { amount: "7.50", currency: "USD" } } })).body,
    );
    expect(done).toMatchObject({
      state: "accounted",
      released: { amount: "50.00" },
      verified: { amount: "42.50" },
      returned: { amount: "7.50" },
      unexplained: { amount: "0.00" },
    });
    expect(done.events.map((e) => e.kind)).toEqual([
      "requested", "approved", "released", "receipt_submitted", "receipt_verified", "balance_returned",
    ]);
    const list = Paginated(CashRequest).parse((await call("GET", "/cash-requests", { token: supervisor })).body);
    // ADD-37: a Site manager sees every section's cash requests.
    expect(list.items.some((c) => c.section_id === SEED_IDS.sectionSouth)).toBe(true);
  });
});

describe("VITE_MOCK_FLAKY and VITE_MOCK_DELAY_MS", () => {
  // A second, isolated server on another origin with scripted randomness.
  const FLAKY_BASE = BASE.replace("mock.test", "flaky.test");
  const rolls: number[] = [];
  const flaky = createMockApi({
    baseUrl: FLAKY_BASE,
    clock: () => new Date(FIXED_NOW),
    flaky: true,
    delayMs: 40,
    random: () => rolls.shift() ?? 0.99,
  });
  beforeAll(() => server.use(...flaky.handlers));

  async function flakyLogin() {
    const res = await fetch(`${FLAKY_BASE}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone_or_email: "farai", password: "demo" }),
    });
    return LoginResponse.parse(await res.json()).access_token;
  }
  const depart = (token: string, key: string) =>
    fetch(`${FLAKY_BASE}/deployments/${SEED_IDS.releasedDeployment}/depart`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": key },
      body: JSON.stringify({ occurred_at: at("15:00") }),
    });

  it("adds the configured latency", async () => {
    const started = Date.now();
    await fetch(`${FLAKY_BASE}/geofences`, { headers: { Authorization: `Bearer ${await flakyLogin()}` } });
    expect(Date.now() - started).toBeGreaterThanOrEqual(35);
  });

  it("can drop a request before it is applied", async () => {
    const token = await flakyLogin();
    rolls.push(0.01, 0.9); // fail (< 5 %), lose the request
    await expect(depart(token, "k-drop")).rejects.toThrow();
    expect(flaky.runtime.db().deployments.find((d) => d.id === SEED_IDS.releasedDeployment)?.status).toBe("released");
    flaky.reset();
  });

  it("can lose the response after applying it; the retry with the same key replays (INV-09)", async () => {
    const token = await flakyLogin();
    rolls.push(0.01, 0.1); // fail (< 5 %), lose the response
    await expect(depart(token, "k-lost")).rejects.toThrow();
    expect(flaky.runtime.db().deployments.find((d) => d.id === SEED_IDS.releasedDeployment)?.status).toBe("departed");
    const retry = await depart(token, "k-lost");
    expect(retry.status).toBe(200);
    expect(retry.headers.get("Idempotent-Replayed")).toBe("true");
    const departures = flaky.runtime.db().events.filter((e) => e.deployment_id === SEED_IDS.releasedDeployment && e.kind === "departed");
    expect(departures).toHaveLength(1);
    flaky.reset();
  });
});
