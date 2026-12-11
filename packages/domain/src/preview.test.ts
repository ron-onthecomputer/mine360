import { describe, expect, it } from "vitest";
import { harareLocalToIso, hoursBetween, isoToHarareLocal } from "./local-time";
import { cashTotalPreview, planTonnesPreview, releasePreview } from "./preview";

const ex01 = {
  travel_fuel_l_per_km: 2,
  working_fuel_l_per_h: 20,
  idle_fuel_l_per_h: 5,
  min_reserve_l: 40,
  bucket_size_m3: 2,
  typical_fill_pct: 80,
  normal_cycle_s: 60,
  material_density_t_per_m3: 1.5,
};

describe("releasePreview (mirrors the server; spec §12 golden numbers)", () => {
  it("gives EX 01's 101 L, 139 L, 48 L and 576 t", () => {
    expect(releasePreview(ex01, { one_way_distance_km: 4, planned_working_h: 4, planned_idle_h: 1, fuel_at_release_l: 240 })).toEqual({
      travel_l: 16,
      working_l: 80,
      idle_l: 5,
      total_l: 101,
      remaining_after_return_l: 139,
      low_fuel_threshold_l: 48,
      expected_scoops: 240,
      expected_t: 576,
    });
  });

  it("has no expected output for a machine without bucket figures", () => {
    const truck = { travel_fuel_l_per_km: 0.45, working_fuel_l_per_h: 8, idle_fuel_l_per_h: 3, min_reserve_l: 50 };
    const p = releasePreview(truck, { one_way_distance_km: 4, planned_working_h: 4, planned_idle_h: 1, fuel_at_release_l: 300 });
    expect(p.expected_t).toBeNull();
    expect(p.expected_scoops).toBeNull();
    expect(p.total_l).toBe(38.6);
  });

  it("treats blank inputs as zero instead of NaN", () => {
    const p = releasePreview(ex01, { one_way_distance_km: Number.NaN, planned_working_h: 4, planned_idle_h: 1, fuel_at_release_l: 240 });
    expect(p.travel_l).toBe(0);
  });
});

describe("Harare local time", () => {
  it("converts form values to UTC and back", () => {
    expect(harareLocalToIso("2026-11-26T07:00")).toBe("2026-11-26T05:00:00.000Z");
    expect(isoToHarareLocal("2026-11-26T05:18:00Z")).toBe("2026-11-26T07:18");
    expect(isoToHarareLocal("2026-11-26T22:30:00Z")).toBe("2026-11-27T00:30");
  });
});

describe("hoursBetween (planned working time = planned finish − planned start)", () => {
  it("gives the hours between the planned start and finish, across midnight too", () => {
    expect(hoursBetween("2026-11-26T08:15", "2026-11-26T13:15")).toBe(5);
    expect(hoursBetween("2026-11-26T07:00", "2026-11-26T14:20")).toBe(7.33);
    expect(hoursBetween("2026-11-26T22:00", "2026-11-27T04:30")).toBe(6.5);
  });

  it("gives null when a time is missing or the finish is not after the start", () => {
    expect(hoursBetween("", "2026-11-26T13:15")).toBeNull();
    expect(hoursBetween("2026-11-26T13:15", "2026-11-26T13:15")).toBeNull();
    expect(hoursBetween("2026-11-26T13:15", "2026-11-26T08:00")).toBeNull();
  });
});

describe("planTonnesPreview (ADD-52)", () => {
  it("multiplies the planned litres by the baseline, and gives no tonnes without a baseline", () => {
    expect(planTonnesPreview([1500, 500, Number.NaN], 3)).toEqual({ fuel_l: 2000, tonnes: 6000 });
    expect(planTonnesPreview([100], null)).toEqual({ fuel_l: 100, tonnes: null });
  });
});

describe("cashTotalPreview (ADD-62)", () => {
  it("adds items and charges in cents and ignores unreadable rows", () => {
    expect(cashTotalPreview(["80.00", "20", "0.1", "0.2"])).toBe("100.30");
    expect(cashTotalPreview(["", "abc", undefined])).toBe("0.00");
  });
});
