import { describe, expect, it } from "vitest";
import { CancelForm, FinishForm, OccurredAtForm, PauseForm } from "./deployment-actions";
import { ReleaseForm } from "./release";

const issues = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  result.success ? [] : (result.error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`);

const release = {
  shift_id: "shf_1",
  section_id: "sec_north",
  primary_equipment_id: "eq_ex01",
  operator_id: "usr_tinashe",
  support_equipment_ids: ["eq_tt02"],
  planned_start_at: "2026-11-26T07:00",
  planned_finish_at: "2026-11-26T14:00",
  one_way_distance_km: 4,
  planned_working_h: 7,
  planned_idle_h: 3,
  fuel_at_release_l: 240,
  fuel_check_method: "Dipstick",
  departure_alert_after_min: 15,
  low_fuel_warning_margin_l: 10,
  work_area_id: "gf_north_pit",
  expected_output_t: 576,
  tank_capacity_l: 300,
};

describe("ReleaseForm", () => {
  it("accepts the example release", () => {
    expect(issues(ReleaseForm.safeParse(release))).toEqual([]);
  });

  it("needs an explanation when no loader or truck is chosen", () => {
    expect(issues(ReleaseForm.safeParse({ ...release, support_equipment_ids: [] }))).toEqual([
      "support_unavailable_reason: No loader or truck chosen: explain why",
    ]);
    expect(issues(ReleaseForm.safeParse({ ...release, support_equipment_ids: [], support_unavailable_reason: "TT 02 tyre change" }))).toEqual([]);
  });

  it("keeps fuel within the tank and finish after start", () => {
    expect(issues(ReleaseForm.safeParse({ ...release, fuel_at_release_l: 320, planned_finish_at: "2026-11-26T06:00" }))).toEqual([
      "planned_finish_at: Finish must be after start",
      "fuel_at_release_l: More than the 300 L tank",
    ]);
  });

  it("keeps idle time to the 4 h slider and work to 24 h from the start", () => {
    expect(issues(ReleaseForm.safeParse({ ...release, planned_idle_h: 4.5, planned_working_h: 25 }))).toEqual([
      "planned_idle_h: At most 4 h",
      "planned_finish_at: Plan at most 24 h of work from the start",
    ]);
  });

  it("asks for numbers instead of accepting empty fields", () => {
    expect(issues(ReleaseForm.safeParse({ ...release, one_way_distance_km: Number.NaN }))).toEqual([
      "one_way_distance_km: Enter the one-way distance",
    ]);
  });
});

describe("lifecycle action forms", () => {
  it("prevents an impossible order (INV-07)", () => {
    const start = { occurred_at: "2026-11-26T07:10", not_before: "2026-11-26T07:18", not_before_label: "departure (07:18)" };
    expect(issues(OccurredAtForm.safeParse(start))).toEqual(["occurred_at: Cannot be before the departure (07:18)"]);
    expect(issues(OccurredAtForm.safeParse({ ...start, occurred_at: "2026-11-26T08:15" }))).toEqual([]);
  });

  it("requires a pause reason and the engine question (INV-12)", () => {
    expect(issues(PauseForm.safeParse({ reason: "", started_at: "2026-11-26T10:30" }))).toEqual([
      "reason: Give the reason for the pause",
      "engine_running: Say whether the engine is still running",
    ]);
    expect(issues(PauseForm.safeParse({ reason: "Hose check", engine_running: "no", started_at: "2026-11-26T10:30" }))).toEqual([]);
  });

  it("finish needs quantity + unit + method, or a status + reason (INV-10)", () => {
    expect(issues(FinishForm.safeParse({ occurred_at: "2026-11-26T13:15", status: "measured" }))).toEqual([
      "quantity: Enter the measured quantity",
      "unit: Choose a unit",
      "method: Say how it was measured",
    ]);
    expect(issues(FinishForm.safeParse({ occurred_at: "2026-11-26T13:15", status: "not_measurable" }))).toEqual([
      "reason_if_missing: Explain why there is no measurement",
    ]);
    expect(
      issues(FinishForm.safeParse({ occurred_at: "2026-11-26T13:15", status: "measured", quantity: 520, unit: "t", method: "Weighbridge" })),
    ).toEqual([]);
  });

  it("cancel needs a reason (INV-08)", () => {
    expect(issues(CancelForm.safeParse({ reason: "  " }))).toEqual(["reason: Give the reason for cancelling"]);
  });
});
