import { describe, expect, it } from "vitest";
import { RegisterEquipmentForm } from "./operating-profile";
import { WashPlantRunForm } from "./stockpiles";

const issues = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  result.success ? [] : (result.error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`);

describe("WashPlantRunForm (ADD-47, INV-10)", () => {
  const run = { source_pile_id: "pile_hg1", tonnes_fed: 520, hours_run: 9.5, gold_g: 36 };
  it("accepts a full entry, and 0 as a real measurement", () => {
    expect(issues(WashPlantRunForm.safeParse(run))).toEqual([]);
    expect(issues(WashPlantRunForm.safeParse({ ...run, gold_g: 0 }))).toEqual([]);
  });
  it("needs a reason when a value was not measured", () => {
    expect(issues(WashPlantRunForm.safeParse({ ...run, gold_g: Number.NaN }))).toEqual(["missing_reason: Say why a value was not measured"]);
    expect(issues(WashPlantRunForm.safeParse({ ...run, gold_g: Number.NaN, missing_reason: "Smelt tomorrow" }))).toEqual([]);
  });
});

describe("RegisterEquipmentForm (ADD-50)", () => {
  const machine = { code: "TT 04", category: "tipper" as const, make_model: "", tank_capacity_l: 400, section_id: "sec_north" };
  it("needs a tipper's designed carry capacity", () => {
    expect(issues(RegisterEquipmentForm.safeParse({ ...machine, designed_capacity_t: Number.NaN }))).toEqual([
      "designed_capacity_t: Enter how many tonnes a full load carries",
    ]);
    expect(issues(RegisterEquipmentForm.safeParse({ ...machine, designed_capacity_t: 20 }))).toEqual([]);
    expect(issues(RegisterEquipmentForm.safeParse({ ...machine, category: "loader", designed_capacity_t: Number.NaN }))).toEqual([]);
  });
});
