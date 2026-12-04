import type { LivePosition } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { DEFAULT_INTERVAL_MS, HISTORY_MS, lerpHeading, LivePositionsStore } from "./positions-store";

const T0 = Date.parse("2026-11-26T10:00:00.000Z");

function fix(overrides: Partial<LivePosition> & { at: number }): LivePosition {
  const { at, ...rest } = overrides;
  return {
    type: "position",
    equipment_id: "eq_tt01",
    code: "TT 01",
    category: "tipper",
    lat: -17.1,
    lon: 31.05,
    heading_deg: 90,
    speed_kmh: 25,
    state: "travelling",
    operator_name: "Kudakwashe Marufu",
    state_since: new Date(at - 60_000).toISOString(),
    ts: new Date(at).toISOString(),
    ...rest,
  };
}

describe("LivePositionsStore", () => {
  it("glides from the drawn position to the new fix over one interval, never beyond it", () => {
    const store = new LivePositionsStore();
    store.replace([fix({ at: T0, lon: 31.05 })], T0);
    store.apply(fix({ at: T0 + 5000, lon: 31.051 }), T0 + 5000);

    const halfway = store.sampleOne("eq_tt01", T0 + 7500);
    expect(halfway?.lon).toBeCloseTo(31.0505, 6);
    expect(halfway?.moving).toBe(true);

    // Long after the interval (but before staleness), it rests exactly on the newest fix.
    for (const t of [T0 + 10_000, T0 + 14_000]) {
      const later = store.sampleOne("eq_tt01", t);
      expect(later?.lon).toBe(31.051);
      expect(later?.moving).toBe(false);
    }
  });

  it("continues smoothly when a fix arrives mid-glide (starts from where it is drawn)", () => {
    const store = new LivePositionsStore();
    store.replace([fix({ at: T0, lon: 31.05 })], T0);
    store.apply(fix({ at: T0 + 5000, lon: 31.051 }), T0 + 5000);
    const drawn = store.sampleOne("eq_tt01", T0 + 7500)?.lon ?? 0;
    store.apply(fix({ at: T0 + 10_000, lon: 31.052 }), T0 + 7500);
    expect(store.sampleOne("eq_tt01", T0 + 7500)?.lon).toBeCloseTo(drawn, 9);
  });

  it("becomes stale after 2 missed report intervals, at its last known position", () => {
    const store = new LivePositionsStore();
    store.replace([fix({ at: T0 })], T0);
    store.apply(fix({ at: T0 + 5000, lon: 31.051 }), T0 + 5000);
    expect(store.sampleOne("eq_tt01", T0 + 5000 + 10_000)?.stale).toBe(false);
    const stale = store.sampleOne("eq_tt01", T0 + 5000 + 11_000);
    expect(stale?.stale).toBe(true);
    expect(stale?.state).toBe("stale");
    expect(stale?.reportedState).toBe("travelling");
    expect(stale?.lon).toBe(31.051);
    expect(stale?.speedKmh).toBe(0);
  });

  it("uses the default interval until two fixes are seen", () => {
    const store = new LivePositionsStore();
    store.replace([fix({ at: T0 })], T0);
    expect(store.sampleOne("eq_tt01", T0 + 2 * DEFAULT_INTERVAL_MS)?.stale).toBe(false);
    expect(store.sampleOne("eq_tt01", T0 + 2 * DEFAULT_INTERVAL_MS + 1000)?.stale).toBe(true);
  });

  it("treats a server 'stale' state as stale, and corrects clock skew from fresher vehicles", () => {
    const store = new LivePositionsStore();
    const skew = 3000; // device clock 3 s ahead of the server
    store.replace(
      [
        fix({ at: T0 }),
        fix({ at: T0 - 40 * 60_000, equipment_id: "eq_tt03", code: "TT 03", state: "stale" }),
      ],
      T0 + skew,
    );
    const tt03 = store.sampleOne("eq_tt03", T0 + skew);
    expect(tt03?.stale).toBe(true);
    expect(T0 + skew - (tt03?.lastSeenMs ?? 0)).toBe(40 * 60_000);
    expect(store.sampleOne("eq_tt01", T0 + skew)?.lastSeenMs).toBe(T0 + skew);
  });

  it("ignores out-of-order and duplicate fixes", () => {
    const store = new LivePositionsStore();
    store.replace([fix({ at: T0, lon: 31.05 })], T0);
    store.apply(fix({ at: T0 + 5000, lon: 31.051 }), T0 + 5000);
    const version = store.version;
    store.apply(fix({ at: T0 + 2000, lon: 31.9 }), T0 + 6000);
    store.apply(fix({ at: T0 + 5000, lon: 31.9 }), T0 + 6000);
    expect(store.version).toBe(version);
    expect(store.sampleOne("eq_tt01", T0 + 20_000)?.lon).toBe(31.051);
  });

  it("replaces the fleet with each snapshot (vehicles missing from it are dropped)", () => {
    const store = new LivePositionsStore();
    store.replace([fix({ at: T0 }), fix({ at: T0, equipment_id: "eq_fl01", code: "FL 01" })], T0);
    store.replace([fix({ at: T0 + 5000 })], T0 + 5000);
    expect(store.ids()).toEqual(["eq_tt01"]);
  });

  it("keeps 15 minutes of history for the trail", () => {
    const store = new LivePositionsStore();
    store.replace([fix({ at: T0 })], T0);
    for (let t = T0 + 5000; t <= T0 + 20 * 60_000; t += 5000) store.apply(fix({ at: t, lon: 31.05 + (t - T0) / 1e9 }), t);
    const history = store.history("eq_tt01");
    const first = history[0]?.tsMs ?? 0;
    const last = history[history.length - 1]?.tsMs ?? 0;
    expect(last - first).toBeLessThanOrEqual(HISTORY_MS);
    expect(last - first).toBeGreaterThan(HISTORY_MS - 10_000);
  });

  it("jumps instead of gliding when reduced motion is on, or after a long jump", () => {
    const store = new LivePositionsStore();
    store.setSmooth(false);
    store.replace([fix({ at: T0, lon: 31.05 })], T0);
    store.apply(fix({ at: T0 + 5000, lon: 31.051 }), T0 + 5000);
    expect(store.sampleOne("eq_tt01", T0 + 5001)?.lon).toBe(31.051);

    const smooth = new LivePositionsStore();
    smooth.replace([fix({ at: T0, lon: 31.05 })], T0);
    smooth.apply(fix({ at: T0 + 5000, lon: 31.08 }), T0 + 5000); // ≈ 3 km
    expect(smooth.sampleOne("eq_tt01", T0 + 5001)?.lon).toBe(31.08);
  });

  it("reports whether anything is still moving", () => {
    const store = new LivePositionsStore();
    store.replace([fix({ at: T0 })], T0);
    expect(store.isAnimating(T0)).toBe(false);
    store.apply(fix({ at: T0 + 5000, lon: 31.051 }), T0 + 5000);
    expect(store.isAnimating(T0 + 6000)).toBe(true);
    expect(store.isAnimating(T0 + 10_001)).toBe(false);
  });
});

describe("lerpHeading", () => {
  it("turns the short way round", () => {
    expect(lerpHeading(350, 10, 0.5)).toBeCloseTo(0, 6);
    expect(lerpHeading(10, 350, 0.5)).toBeCloseTo(0, 6);
    expect(lerpHeading(90, 180, 0.5)).toBeCloseTo(135, 6);
  });
});
