import { describe, expect, it } from "vitest";
import { OperatingProfileForm } from "./operating-profile";
import { ReportPeriodForm } from "./report-period";

const valid = {
  valid_from: "2026-11-27T06:00",
  tank_capacity_l: 300,
  bucket_size_m3: Number.NaN,
  typical_fill_pct: 80,
  travel_fuel_l_per_km: 2,
  travel_speed_kmh: 5,
  working_fuel_l_per_h: 20,
  idle_fuel_l_per_h: 5,
  normal_cycle_s: Number.NaN,
  min_reserve_l: 40,
  material_density_t_per_m3: 1.5,
  figures_source: "Manufacturer sheet",
  not_before: "2026-11-01T06:00",
};

const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  Object.fromEntries((r.error?.issues ?? []).map((i) => [i.path.join("."), i.message]));

describe("OperatingProfileForm", () => {
  it("accepts a new version and treats empty optional numbers as not given", () => {
    const r = OperatingProfileForm.safeParse(valid);
    expect(r.success).toBe(true);
    expect(r.data?.bucket_size_m3).toBeUndefined();
    expect(r.data?.typical_fill_pct).toBe(80);
  });

  it("requires the figures source, a reserve below the tank and a start after the current version", () => {
    const r = OperatingProfileForm.safeParse({ ...valid, figures_source: " ", min_reserve_l: 300, valid_from: "2026-10-01T06:00" });
    expect(issues(r)).toMatchObject({
      figures_source: expect.stringContaining("Say where the figures come from"),
      min_reserve_l: "Must be less than the tank size",
      valid_from: "Must be after the current version's start",
    });
  });

  it("requires the mandatory figures", () => {
    expect(issues(OperatingProfileForm.safeParse({ ...valid, working_fuel_l_per_h: Number.NaN }))).toMatchObject({
      working_fuel_l_per_h: "Enter the working fuel use",
    });
  });
});

describe("ReportPeriodForm", () => {
  it("accepts a period and rejects an inverted, future or too long one", () => {
    expect(ReportPeriodForm.safeParse({ from: "2026-11-20", to: "2026-11-26", max: "2026-11-27" }).success).toBe(true);
    expect(issues(ReportPeriodForm.safeParse({ from: "2026-11-26", to: "2026-11-20" }))).toMatchObject({ to: "Must be on or after the first day" });
    expect(issues(ReportPeriodForm.safeParse({ from: "2026-11-26", to: "2026-11-28", max: "2026-11-27" }))).toMatchObject({ to: "Cannot be in the future" });
    expect(issues(ReportPeriodForm.safeParse({ from: "2024-01-01", to: "2026-11-26" }))).toMatchObject({ from: "At most 366 days in one export" });
  });
});
