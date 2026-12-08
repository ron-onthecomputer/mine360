import { DeploymentEstimates, OverviewSummary } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { SEED_IDS } from "./seed";
import { at, useMockApi } from "./test/harness";

const { api, call, login } = useMockApi();

describe("EX 01 example deployment estimates (CLAUDE.md §8, spec §12 golden test)", () => {
  it("returns the client's exact figures, each with its own kind and unit (INV-11)", async () => {
    const token = await login("manager");
    const res = await call("GET", `/deployments/${SEED_IDS.exampleDeployment}/estimates`, { token });
    expect(res.status).toBe(200);
    const e = DeploymentEstimates.parse(res.body);

    expect(e.fuel.travel_l.value).toBe(16);
    expect(e.fuel.working_l.value).toBe(80);
    expect(e.fuel.idle_l.value).toBe(5);
    expect(e.fuel.total_l).toMatchObject({ value: 101, unit: "L", kind: "expected", available: true });
    expect(e.fuel.remaining_after_return_l).toMatchObject({ value: 139, unit: "L" });
    expect(e.fuel.low_fuel_threshold_l).toMatchObject({ value: 48, unit: "L" });

    expect(e.scoops).toEqual({ expected: 240, accepted: 230 });
    expect(e.output.expected_t).toMatchObject({ kind: "expected", value: 576, unit: "t", available: true });
    expect(e.output.camera_estimate_t).toMatchObject({ kind: "camera_estimate", value: 552, unit: "t", simulated: true });
    expect(e.output.measured_t).toMatchObject({ kind: "measured", value: 520, unit: "t", available: true });
    // INV-15: no forecast once the deployment is over.
    expect(e.output.forecast_t).toMatchObject({ kind: "forecast", value: null, available: false });
  });

  it("seeds the 230 accepted cycles inside work time and outside the 10:30–10:45 pause", () => {
    const cycles = api.runtime.db().observations.filter(
      (o) => o.deployment_id === SEED_IDS.exampleDeployment && o.kind === "scoop_cycle" && o.status === "accepted",
    );
    expect(cycles).toHaveLength(230);
    for (const c of cycles) {
      expect(c.observed_at > at("08:15") && c.observed_at < at("13:15")).toBe(true);
      expect(c.observed_at >= at("10:30") && c.observed_at < at("10:45")).toBe(false);
      expect(c.simulated).toBe(true);
    }
  });

  it("uses the deployment snapshot, not the machine's current figures (INV-05)", async () => {
    const token = await login("manager");
    const created = await call("POST", `/equipment/${SEED_IDS.ex01}/operating-profiles`, {
      token,
      body: {
        valid_from: new Date("2026-11-26T16:00:00Z").toISOString(),
        tank_capacity_l: 300,
        bucket_size_m3: 2.5,
        typical_fill_pct: 90,
        travel_fuel_l_per_km: 3,
        travel_speed_kmh: 5,
        working_fuel_l_per_h: 30,
        idle_fuel_l_per_h: 6,
        normal_cycle_s: 50,
        min_reserve_l: 50,
        material_density_t_per_m3: 1.6,
        figures_source: "New engine",
      },
    });
    expect(created.status).toBe(201);
    const res = await call("GET", `/deployments/${SEED_IDS.exampleDeployment}/estimates`, { token });
    const e = DeploymentEstimates.parse(res.body);
    expect(e.fuel.total_l.value).toBe(101);
    expect(e.output.expected_t.value).toBe(576);
  });

  it("keeps expected and measured separate in the overview (INV-10, INV-11)", async () => {
    const token = await login("boss");
    const res = await call("GET", "/overview", { token });
    const overview = OverviewSummary.parse(res.body);
    // EX 01 576 t + FL 01 + EX 02 expected; measured is only EX 01's 520 t.
    expect(overview.output.measured_t).toBe(520);
    expect(overview.output.expected_t).toBeGreaterThan(576);
  });
});
