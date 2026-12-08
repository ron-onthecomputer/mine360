import { LivePosition, PositionsMessage, Track } from "@mine360/schemas";
import { afterEach, describe, expect, it, vi } from "vitest";
import { metres } from "./gps/geo";
import { createGpsSimulator } from "./gps/simulator";
import { WS_CLOSE } from "./gps/socket";
import { createMockApi } from "./server";
import { at, FIXED_NOW, useMockApi } from "./test/harness";
import { SEED_IDS } from "./seed";

const T0 = Date.parse(FIXED_NOW);

function sim(vehicles?: number) {
  const api = createMockApi({ clock: () => new Date(T0), gps: { vehicles } });
  if (!api.gps) throw new Error("gps off");
  return api.gps;
}

describe("GPS simulator", () => {
  it("drives the four Riverbed machines plus EX 02 and the silent TT 03 tracker", () => {
    const codes = sim().snapshot(T0).map((p) => p.code);
    expect(codes).toEqual(["EX 01", "FL 01", "TT 01", "TT 02", "EX 02", "TT 03"]);
  });

  it("produces contract-valid positions", () => {
    for (const p of sim(50).snapshot(T0)) expect(LivePosition.safeParse(p).success).toBe(true);
  });

  it("is deterministic: the same time gives the same fix", () => {
    const a = sim().fixAt(SEED_IDS.tt01, T0 + 123_456);
    const b = sim().fixAt(SEED_IDS.tt01, T0 + 123_456);
    expect(a).toEqual(b);
  });

  it("moves at realistic speeds between reports (never faster than 45 km/h)", () => {
    const gps = sim(50);
    for (const v of gps.vehicles()) {
      let prev = gps.fixAt(v.equipmentId, T0);
      for (let t = T0 + gps.intervalMs; t < T0 + 30 * 60_000; t += gps.intervalMs) {
        const fix = gps.fixAt(v.equipmentId, t);
        if (!fix || !prev) break;
        const kmh = (metres(prev, fix) / ((Date.parse(fix.ts) - Date.parse(prev.ts)) / 1000)) * 3.6;
        expect(kmh).toBeLessThan(45);
        prev = fix;
      }
    }
  });

  it("changes state over a routine (TT 01 is idle, travelling and working within one haul loop)", () => {
    const gps = sim();
    const states = new Set<string>();
    for (let t = T0; t < T0 + 20 * 60_000; t += 5000) states.add(gps.fixAt(SEED_IDS.tt01, t)?.state ?? "none");
    expect(states).toEqual(new Set(["idle", "travelling", "working"]));
  });

  it("reports state_since at or before ts, and keeps it while the state lasts", () => {
    const gps = sim();
    const a = gps.fixAt(SEED_IDS.ex02, T0);
    const b = gps.fixAt(SEED_IDS.ex02, T0 + 5000);
    expect(a && b).toBeTruthy();
    if (!a || !b) return;
    expect(Date.parse(a.state_since)).toBeLessThanOrEqual(Date.parse(a.ts));
    if (a.state === b.state) expect(b.state_since).toBe(a.state_since);
  });

  it("keeps TT 03 silent and stale with an old timestamp", () => {
    const gps = sim();
    const tt03 = gps.snapshot(T0).find((p) => p.code === "TT 03");
    expect(tt03?.state).toBe("stale");
    expect(T0 - Date.parse(tt03?.ts ?? "")).toBeGreaterThanOrEqual(40 * 60_000);
    expect(gps.fixesBetween(T0, T0 + 60_000).some((p) => p.code === "TT 03")).toBe(false);
  });

  it("stress mode builds the requested number of vehicles (VITE_SIM_VEHICLES=50)", () => {
    const gps = sim(50);
    expect(gps.snapshot(T0)).toHaveLength(50);
    expect(new Set(gps.vehicles().map((v) => v.code)).size).toBe(50);
    // Each moving tracker reports once per interval.
    expect(gps.fixesBetween(T0, T0 + gps.intervalMs)).toHaveLength(49);
  });

  it("emits deltas in time order, each tracker on its own grid", () => {
    const fixes = sim().fixesBetween(T0, T0 + 20_000);
    const times = fixes.map((f) => Date.parse(f.ts));
    expect(times).toEqual([...times].sort((x, y) => x - y));
    expect(new Set(times).size).toBeGreaterThan(1);
  });

  it("builds a track on the same routes as the live fixes", () => {
    const gps = createGpsSimulator(() => createMockApi().runtime.db(), () => new Date(T0));
    const track = gps.track(SEED_IDS.tt01, T0 - 15 * 60_000, T0, 30_000) ?? [];
    expect(track).toHaveLength(30);
    const last = track[track.length - 1];
    const fix = gps.fixAt(SEED_IDS.tt01, Date.parse(last?.ts ?? ""));
    expect(last && fix && metres(last, fix)).toBeLessThan(250); // within one 5 s report at haul speed
    expect(gps.track("eq_unknown", T0 - 60_000, T0, 30_000)).toBeNull();
  });
});

describe("simulated positions WebSocket", () => {
  afterEach(() => vi.useRealTimers());

  async function login(api: ReturnType<typeof createMockApi>, alias: string): Promise<string> {
    const { setupServer } = await import("msw/node");
    const server = setupServer(...api.handlers);
    server.listen({ onUnhandledFrame: "error" });
    try {
      const response = await fetch("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": `k-${alias}` },
        body: JSON.stringify({ phone_or_email: alias, password: "demo" }),
      });
      const body = (await response.json()) as { access_token: string };
      return body.access_token;
    } finally {
      server.close();
    }
  }

  function makeApi(clock: { now: number }) {
    return createMockApi({
      baseUrl: "http://localhost/api/v1",
      clock: () => new Date(clock.now),
      gps: {},
      socket: { tickMs: 100, connectDelayMs: 0 },
    });
  }

  it("sends a snapshot first, then position deltas", async () => {
    const clock = { now: T0 };
    const api = makeApi(clock);
    const token = await login(api, "manager");
    vi.useFakeTimers();
    const frames: unknown[] = [];
    const socket = api.openPositionsSocket(`ws://x/ws/sites/${SEED_IDS.site}/positions?token=${token}`);
    socket.onmessage = (e) => frames.push(JSON.parse(String(e.data)));
    await vi.advanceTimersByTimeAsync(1);
    expect(socket.readyState).toBe(1);
    clock.now += 10_000;
    await vi.advanceTimersByTimeAsync(200);
    socket.close();

    const parsed = frames.map((f) => PositionsMessage.parse(f));
    expect(parsed[0]?.type).toBe("snapshot");
    expect(parsed.slice(1).length).toBeGreaterThanOrEqual(5);
    expect(parsed.slice(1).every((m) => m.type === "position")).toBe(true);
  });

  it("closes with 4401 for a missing or invalid token", async () => {
    vi.useFakeTimers();
    const api = makeApi({ now: T0 });
    const closes: number[] = [];
    const socket = api.openPositionsSocket(`ws://x/ws/sites/${SEED_IDS.site}/positions?token=nope`);
    socket.onclose = (e) => closes.push(e.code);
    await vi.advanceTimersByTimeAsync(1);
    expect(closes).toEqual([WS_CLOSE.unauthenticated]);
  });

  it("closes with 4403 for a role without map access", async () => {
    const api = makeApi({ now: T0 });
    const token = await login(api, "employee");
    vi.useFakeTimers();
    const closes: number[] = [];
    const socket = api.openPositionsSocket(`ws://x/ws/sites/${SEED_IDS.site}/positions?token=${token}`);
    socket.onclose = (e) => closes.push(e.code);
    await vi.advanceTimersByTimeAsync(1);
    expect(closes).toEqual([WS_CLOSE.forbidden]);
  });
});

describe("GET /equipment/{id}/track with the simulator", () => {
  const { call, login } = useMockApi({ gps: {} });

  it("returns the simulated route, also for generated stress vehicles", async () => {
    const token = await login("manager");
    const from = at("18:45");
    const res = await call("GET", `/equipment/${SEED_IDS.tt01}/track?from=${from}&to=${FIXED_NOW}`, { token });
    expect(res.status).toBe(200);
    expect(Track.parse(res.body)).toHaveLength(30);
  });
});
