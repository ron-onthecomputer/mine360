import { describe, expect, it } from "vitest";
import { CreateClockEventRequest } from "../attendance";
import { ManagerClockForm } from "./attendance";

const issues = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  result.success ? [] : (result.error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`);

describe("CreateClockEventRequest (ADD-40)", () => {
  it("needs the location for a self clock-in", () => {
    expect(issues(CreateClockEventRequest.safeParse({ kind: "in" }))).toEqual([
      "lat: Your location is needed to clock in",
      "lon: Your location is needed to clock in",
      "accuracy_m: Your location is needed to clock in",
    ]);
    expect(issues(CreateClockEventRequest.safeParse({ kind: "in", lat: -17.1, lon: 31.05, accuracy_m: 8 }))).toEqual([]);
  });

  it("needs no location when a manager clocks a worker in", () => {
    expect(issues(CreateClockEventRequest.safeParse({ kind: "in", employee_id: "usr_rumbi", occurred_at: "2026-11-28T04:55:00Z" }))).toEqual([]);
  });
});

describe("ManagerClockForm (ADD-40, INV-07)", () => {
  const base = { kind: "out" as const, occurred_at: "2026-11-28T14:00", not_after: "2026-11-28T15:00" };

  it("accepts a time between the previous event and now", () => {
    expect(issues(ManagerClockForm.safeParse({ ...base, not_before: "2026-11-28T06:40", not_before_label: "clock-in (06:40)" }))).toEqual([]);
  });

  it("refuses a clock-out before the clock-in", () => {
    expect(issues(ManagerClockForm.safeParse({ ...base, occurred_at: "2026-11-28T06:00", not_before: "2026-11-28T06:40", not_before_label: "clock-in (06:40)" }))).toEqual([
      "occurred_at: Cannot be before the clock-in (06:40)",
    ]);
  });

  it("refuses a time in the future", () => {
    expect(issues(ManagerClockForm.safeParse({ ...base, occurred_at: "2026-11-28T16:00" }))).toEqual(["occurred_at: Cannot be in the future"]);
  });
});
