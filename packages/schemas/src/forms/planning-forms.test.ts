import { describe, expect, it } from "vitest";
import { DailyPlanForm, OreGradingForm, TaskPlanForm } from "./planning";

const issues = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  result.success ? [] : (result.error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`);

describe("OreGradingForm (ADD-43)", () => {
  it("needs a sand % between 0 and 100 and who graded it", () => {
    expect(issues(OreGradingForm.safeParse({ work_area_id: "gf_north_pit", sand_pct: 120, grade_g_per_t: 5, label: "high", geologist_name: " " }))).toEqual([
      "sand_pct: Between 0 and 100",
      "geologist_name: Who graded it?",
    ]);
  });
});

describe("DailyPlanForm (ADD-44, ADD-51)", () => {
  const fuel = { equipment_id: "eq_ex01", fuel_l: 150, oil_l: 2, grease_kg: 1 };
  it("accepts a plan with fuel and tonnes", () => {
    expect(issues(DailyPlanForm.safeParse({ fuel_lines: [fuel], area_lines: [{ work_area_id: "gf_north_pit", planned_t: 600 }] }))).toEqual([]);
  });
  it("refuses an empty plan, a machine twice and a line with nothing in it", () => {
    expect(issues(DailyPlanForm.safeParse({ fuel_lines: [], area_lines: [] }))).toEqual(["area_lines: Plan at least one machine or work area"]);
    expect(issues(DailyPlanForm.safeParse({ fuel_lines: [fuel, { ...fuel, fuel_l: 0, oil_l: 0, grease_kg: 0 }], area_lines: [] }))).toEqual([
      "fuel_lines.1.equipment_id: Already planned",
      "fuel_lines.1.fuel_l: Plan some fuel, oil or grease",
    ]);
  });
});

describe("TaskPlanForm (ADD-48)", () => {
  const window = { window_from: "2026-12-08T07:00", window_to: "2026-12-08T15:00" };
  it("keeps tasks inside the planned hours, in order, and names Other", () => {
    expect(
      issues(
        TaskPlanForm.safeParse({
          ...window,
          tasks: [
            { kind: "scraping", from_at: "2026-12-08T06:30", to_at: "2026-12-08T09:00" },
            { kind: "other", from_at: "2026-12-08T08:30", to_at: "2026-12-08T08:00" },
          ],
        }),
      ),
    ).toEqual([
      "tasks.0.from_at: Before the planned start",
      "tasks.1.other_text: Say what the task is",
      "tasks.1.to_at: Must end after it starts",
      "tasks.1.from_at: Overlaps the task before",
    ]);
  });
});
