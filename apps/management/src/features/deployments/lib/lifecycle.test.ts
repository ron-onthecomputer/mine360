import type { DeploymentEvent } from "@mine360/schemas";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { atOrAfter, availableActions, notBeforeInstant, openPause, orderContext } from "./lifecycle";

const ev = (id: string, kind: DeploymentEvent["kind"], occurred_at: string, payload: Record<string, unknown> = {}): DeploymentEvent => ({
  id,
  kind,
  occurred_at,
  recorded_at: occurred_at,
  source: "manual",
  reported_by_name: "Farai Ncube",
  camera_observation_id: null,
  payload,
});

const events = [
  ev("1", "released", "2026-11-26T05:00:00Z"),
  ev("2", "departed", "2026-11-26T05:18:00Z"),
  ev("3", "departed", "2026-11-26T05:20:00Z"),
  ev("4", "work_started", "2026-11-26T06:15:00Z"),
  ev("5", "paused", "2026-11-26T08:30:00Z", { pause_id: "p1" }),
  ev("6", "resumed", "2026-11-26T08:45:00Z", { pause_id: "p1" }),
  ev("7", "paused", "2026-11-26T09:30:00Z", { pause_id: "p2" }),
];

describe("lifecycle helpers", () => {
  // Labels show only the time for today's events: the fixtures are on 26 Nov, so "today" is pinned.
  beforeAll(() => vi.useFakeTimers({ now: new Date("2026-11-26T12:00:00Z"), toFake: ["Date"] }));
  afterAll(() => vi.useRealTimers());

  it("offers only the valid next actions; cancel only before departure (INV-08)", () => {
    expect(availableActions("released")).toEqual(["depart", "cancel"]);
    expect(availableActions("working")).toEqual(["pause", "fuel", "finish"]);
    expect(availableActions("paused")).toEqual(["resume", "fuel"]);
    expect(availableActions("returned")).toEqual([]);
    expect(availableActions("departed")).not.toContain("cancel");
  });

  it("finds the open pause", () => {
    expect(openPause(events)).toEqual({ pauseId: "p2", startedAt: "2026-11-26T09:30:00Z" });
    expect(openPause(events.slice(0, 6))).toBeNull();
  });

  it("gives each action the time it must not precede (INV-07)", () => {
    expect(orderContext("start", events)).toEqual({ not_before: "2026-11-26T07:18", not_before_label: "departure (07:18)" });
    expect(orderContext("finish", events.slice(0, 6))).toEqual({ not_before: "2026-11-26T10:45", not_before_label: "last resume (10:45)" });
    expect(orderContext("resume", events)).toMatchObject({ not_before: "2026-11-26T11:30" });
    expect(orderContext("cancel", events)).toEqual({});
  });

  it("sends a same-minute time as the previous step's exact instant", () => {
    const released = "2026-11-26T08:03:27.000Z";
    expect(atOrAfter("2026-11-26T08:03:00.000Z", released)).toBe(released);
    expect(atOrAfter("2026-11-26T08:04:00.000Z", released)).toBe("2026-11-26T08:04:00.000Z");
    // An earlier minute is kept, so the form/server can reject it.
    expect(atOrAfter("2026-11-26T08:02:00.000Z", released)).toBe("2026-11-26T08:02:00.000Z");
    expect(notBeforeInstant("start", events)).toBe("2026-11-26T05:18:00Z");
  });
});
