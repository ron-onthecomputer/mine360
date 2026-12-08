import { describe, expect, it } from "vitest";
import { CameraReviewForm } from "./camera-review";
import { FuelCountForm, FuelMovementForm } from "./fuel";
import { MaterialRecordForm } from "./production";
import { ShiftPlanForm } from "./shift";

const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  Object.fromEntries((r.error?.issues ?? []).map((i) => [i.path.join("."), i.message]));

describe("CameraReviewForm", () => {
  it("needs a machine before accepting an unattributed observation, but not to reject it", () => {
    expect(issues(CameraReviewForm.safeParse({ decision: "accepted", equipment_id: "", needs_machine: true }))).toEqual({
      equipment_id: "Choose the machine before accepting",
    });
    expect(CameraReviewForm.safeParse({ decision: "rejected", equipment_id: "", needs_machine: true }).success).toBe(true);
    expect(CameraReviewForm.safeParse({ decision: "accepted", equipment_id: "eq_tt03", needs_machine: true }).success).toBe(true);
  });
});

describe("FuelMovementForm", () => {
  const issue = {
    kind: "issue" as const,
    tank_id: "tank_main",
    litres: 50,
    equipment_id: "eq_ex01",
    occurred_at: "2026-11-27T06:20",
    evidence: "Issue slip 1050",
    book_balance_l: 100,
    capacity_l: 20000,
    now: "2026-11-27T10:00",
  };

  it("accepts an issue to a machine within the book balance", () => {
    expect(FuelMovementForm.safeParse(issue).success).toBe(true);
  });

  it("requires the machine for an issue, but not for a delivery", () => {
    expect(issues(FuelMovementForm.safeParse({ ...issue, equipment_id: "" }))).toEqual({
      equipment_id: "Choose the machine that received the fuel",
    });
    expect(FuelMovementForm.safeParse({ ...issue, kind: "delivery", equipment_id: "" }).success).toBe(true);
  });

  it("refuses an issue above the book balance, a delivery above capacity and a future time", () => {
    expect(issues(FuelMovementForm.safeParse({ ...issue, litres: 150 }))).toEqual({ litres: "More than the 100 L book balance" });
    expect(issues(FuelMovementForm.safeParse({ ...issue, kind: "delivery", litres: 19950 }))).toEqual({ litres: "The tank holds 20000 L" });
    expect(issues(FuelMovementForm.safeParse({ ...issue, occurred_at: "2026-11-27T11:00" }))).toEqual({ occurred_at: "Cannot be in the future" });
    expect(issues(FuelMovementForm.safeParse({ ...issue, litres: Number.NaN }))).toEqual({ litres: "Enter the litres" });
  });
});

describe("FuelCountForm", () => {
  it("accepts a count up to the capacity and refuses more", () => {
    const count = { tank_id: "tank_main", litres: 7000, counted_at: "2026-11-27T09:00", capacity_l: 20000, now: "2026-11-27T10:00" };
    expect(FuelCountForm.safeParse(count).success).toBe(true);
    expect(issues(FuelCountForm.safeParse({ ...count, litres: 25000 }))).toEqual({ litres: "The tank holds 20000 L" });
  });
});

describe("MaterialRecordForm", () => {
  const record = {
    stage: "processed" as const,
    quantity: 500,
    unit: "t" as const,
    method: "Plant throughput meter",
    from_section: "",
    to_section: "Wash plant",
    linked_from_id: "",
    occurred_at: "2026-11-27T09:00",
    reporting_period: "2026-11-27",
    now: "2026-11-27T10:00",
    pile_id: "",
  };

  it("accepts a stage record with its method", () => {
    expect(MaterialRecordForm.safeParse(record).success).toBe(true);
  });

  it("keeps gold in grams and material in t or m³ (INV-16)", () => {
    expect(issues(MaterialRecordForm.safeParse({ ...record, stage: "gold_recovered" }))).toEqual({
      unit: "Gold recovered is weighed in grams (g)",
    });
    expect(issues(MaterialRecordForm.safeParse({ ...record, unit: "g" }))).toEqual({ unit: "Use t or m³ for material" });
    expect(MaterialRecordForm.safeParse({ ...record, stage: "gold_recovered", unit: "g", quantity: 36 }).success).toBe(true);
  });

  it("needs the pile for stockpiled and plant-fed records (ADD-45)", () => {
    expect(issues(MaterialRecordForm.safeParse({ ...record, stage: "stockpiled" }))).toEqual({ pile_id: "Choose the pile it went to" });
    expect(issues(MaterialRecordForm.safeParse({ ...record, stage: "plant_fed" }))).toEqual({ pile_id: "Choose the pile it came from" });
    expect(MaterialRecordForm.safeParse({ ...record, stage: "stockpiled", pile_id: "pile_hg1" }).success).toBe(true);
  });

  it("requires the method and the reporting day", () => {
    expect(issues(MaterialRecordForm.safeParse({ ...record, method: " ", reporting_period: "" }))).toMatchObject({
      method: expect.stringContaining("Say how it was measured"),
      reporting_period: "Choose the reporting day",
    });
  });
});


describe("ShiftPlanForm", () => {
  const plan = { date: "2026-11-27", kind: "night", section_ids: ["sec_north"], notes: "", start_time: "18:00", finish_time: "06:00", min_date: "2026-11-27" };
  it("accepts a day or night plan without a target (the PM sets targets, ADD-15)", () => {
    expect(ShiftPlanForm.safeParse(plan).success).toBe(true);
    expect(ShiftPlanForm.safeParse({ ...plan, kind: "evening" }).success).toBe(false);
  });
  it("needs a section and a day that has not passed", () => {
    expect(issues(ShiftPlanForm.safeParse({ ...plan, section_ids: [], date: "2026-11-26" }))).toEqual({
      section_ids: "Choose at least one section",
      date: "Cannot plan a day that has passed",
    });
  });
  it("takes the supervisor's own planned hours (#40); a finish before the start is the next morning", () => {
    expect(ShiftPlanForm.safeParse({ ...plan, start_time: "05:30", finish_time: "17:00" }).success).toBe(true);
    expect(issues(ShiftPlanForm.safeParse({ ...plan, start_time: "07:00", finish_time: "07:00" }))).toEqual({ finish_time: "Finish must differ from the start" });
  });
});
