import { DailyPlan, DeploymentTaskPlan, FuelMovement, FuelRequest, MyDay, OreGrading, Paginated, ProblemDetails, ProductionPlanPeriod } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { SEED_IDS, shiftIdFor } from "./seed";
import { at, useMockApi, type CallResult } from "./test/harness";

/** Phase 4 of addons-4.md: the same cases as backend/tests/test_planning.py. Seed day 26 Nov, now 19:00. */
const { api, call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const DAY = "2026-11-26";

const release = (overrides: Record<string, unknown> = {}) => ({
  shift_id: shiftIdFor(DAY), section_id: SEED_IDS.sectionNorth, primary_equipment_id: SEED_IDS.ex01, operator_id: SEED_IDS.employee,
  support_equipment_ids: [], support_unavailable_reason: "Night dig, no trucks", planned_start_at: at("19:30"), planned_finish_at: at("23:00"),
  one_way_distance_km: 4, planned_working_h: 3, planned_idle_h: 0.5, fuel_at_release_l: 200, fuel_check_method: "Dipstick",
  departure_alert_after_min: 15, low_fuel_warning_margin_l: 10, work_area_id: "gf_north_pit", ...overrides,
});

describe("ore grading (ADD-43)", () => {
  it("records the geologist's grading with rock % worked out; a later one replaces it for planning", async () => {
    const manager = await login("manager");
    const res = await call("POST", "/ore-gradings", {
      token: manager,
      body: { date: DAY, work_area_id: "gf_north_pit", sand_pct: 70, grade_g_per_t: 0.1, label: "high", geologist_name: "Dr Rudo Chari", note: "Richer seam" },
    });
    const list = Paginated(OreGrading).parse((await call("GET", `/ore-gradings?from=${DAY}&to=${DAY}`, { token: manager })).body).items;
    const past = await call("POST", "/ore-gradings", { token: manager, body: { date: "2026-11-25", work_area_id: "gf_north_pit", sand_pct: 1, grade_g_per_t: 1, label: "low", geologist_name: "x" } });
    const stockpile = await call("POST", "/ore-gradings", { token: manager, body: { date: DAY, work_area_id: "gf_wash_plant", sand_pct: 1, grade_g_per_t: 1, label: "low", geologist_name: "x" } });

    expect(res.status).toBe(201);
    expect(OreGrading.parse(res.body)).toMatchObject({ rock_pct: 30, entered_by_name: "Tatenda Moyo", current: true });
    expect(list.filter((g) => g.work_area.id === "gf_north_pit").map((g) => [g.grade_g_per_t, g.current])).toEqual([[0.1, true], [0.08, false]]);
    expect(problemOf(past).errors).toEqual([{ field: "date", message: "Cannot be in the past" }]);
    expect(problemOf(stockpile).errors).toEqual([{ field: "work_area_id", message: "Choose one of the site's work areas" }]);
  });

  it("refuses a release to a work area with no grading for that day, on the work area field", async () => {
    const farai = await login("farai");
    api.runtime.db().oreGradings = api.runtime.db().oreGradings.filter((g) => g.work_area.id !== "gf_north_pit");
    const res = await call("POST", "/deployments", { token: farai, body: release() });
    const noArea = await call("POST", "/deployments", { token: farai, body: release({ work_area_id: undefined }) });

    expect(res.status).toBe(422);
    expect(problemOf(res)).toMatchObject({ code: "ORE_GRADE_REQUIRED" });
    expect(problemOf(res).errors).toEqual([
      { field: "work_area_id", message: "North pit (block B) has no ore grading for 2026-11-26: enter the geologist's grading first" },
    ]);
    expect(problemOf(noArea).errors).toEqual(expect.arrayContaining([{ field: "work_area_id", message: "Choose the work area" }]));
  });
});

describe("daily production and fuel plan (ADD-44, ADD-51, ADD-52)", () => {
  it("totals the day: fuel, oil, grease, tonnes, t/L, and gold = tonnes × grade", async () => {
    const boss = await login("boss");
    const period = ProductionPlanPeriod.parse((await call("GET", `/production-plans?from=${DAY}&to=${DAY}`, { token: boss })).body);
    const [day] = period.days;

    expect(day?.totals).toEqual({ fuel_l: 440, oil_l: 8, grease_kg: 7.5, expected_t: 900, expected_gold_g: 60, planned_t_per_l: 2.05 });
    expect(day?.baseline_t_per_l).toBe(2);
    expect(day?.area_lines.map((a) => [a.work_area.id, a.planned_t, a.grading?.label, a.expected_gold_g])).toEqual([
      ["gf_north_pit", 600, "high", 48],
      ["gf_south_pit", 300, "low", 12],
    ]);
    expect(day?.fuel_lines.find((l) => l.equipment.code === "WP 01")).toMatchObject({ category: "wash_plant", fuel_l: 60 });
    // After release: the forecast and the measured figure stay apart from the plan (INV-11).
    expect(day?.output.forecast_t.kind).toBe("forecast");
    expect(day?.output.measured_t).toMatchObject({ kind: "measured", available: true });
  });

  it("lets a Site manager set a day's plan; a week is the sum of its days; a day that is over cannot change", async () => {
    const manager = await login("manager");
    const body = {
      fuel_lines: [{ equipment_id: SEED_IDS.ex01, fuel_l: 120, oil_l: 2, grease_kg: 1 }],
      area_lines: [{ work_area_id: "gf_north_pit", planned_t: 360 }],
    };
    const set = await call("PUT", "/production-plans/2026-11-27", { token: manager, body });
    const week = ProductionPlanPeriod.parse((await call("GET", "/production-plans?from=2026-11-26&to=2026-11-29", { token: manager })).body);
    const past = await call("PUT", "/production-plans/2026-11-25", { token: manager, body });
    const twice = await call("PUT", "/production-plans/2026-11-27", { token: manager, body: { ...body, fuel_lines: [...body.fuel_lines, ...body.fuel_lines] } });
    const empty = await call("PUT", "/production-plans/2026-11-27", { token: manager, body: { fuel_lines: [], area_lines: [] } });

    expect(set.status, JSON.stringify(set.body)).toBe(200);
    // Not graded for the 27th yet: no gold expected until the geologist grades it.
    expect(DailyPlan.parse(set.body).totals).toMatchObject({ expected_t: 360, planned_t_per_l: 3, expected_gold_g: null });
    expect(week.days.map((d) => d.date)).toEqual([DAY, "2026-11-27"]);
    expect(week.totals).toMatchObject({ fuel_l: 560, expected_t: 1260, expected_gold_g: null, planned_t_per_l: 2.25 });
    expect(past.status).toBe(409);
    expect(problemOf(twice).errors).toEqual([{ field: "fuel_lines[1].equipment_id", message: "Already planned" }]);
    expect(problemOf(empty).errors).toEqual([{ field: "area_lines", message: "Plan at least one machine or work area" }]);
  });

  it("is not for an employee", async () => {
    const employee = await login("employee");
    expect((await call("GET", `/production-plans?from=${DAY}&to=${DAY}`, { token: employee })).status).toBe(403);
  });
});

describe("fuel against the plan (ADD-58)", () => {
  it("approves a request within the machine's plan at once, as the System", async () => {
    const farai = await login("farai");
    // GEN 01: 20 L planned today, nothing issued yet.
    const res = await call("POST", "/fuel-requests", {
      token: farai,
      body: { section_id: SEED_IDS.sectionNorth, equipment_id: SEED_IDS.gen01, litres: 15, reason: "Lights at the plant", low_fuel: false },
    });
    expect(FuelRequest.parse(res.body)).toMatchObject({
      state: "approved", decided_by_name: "System", plan_check: { planned_l: 20, committed_l: 0, remaining_l: 20, within: true, over_l: null },
    });
    const again = FuelRequest.parse(
      (await call("POST", "/fuel-requests", { token: farai, body: { section_id: SEED_IDS.sectionNorth, equipment_id: SEED_IDS.gen01, litres: 10, reason: "More", low_fuel: false } })).body,
    );
    // The approved 15 L counts until it is received.
    expect(again).toMatchObject({ state: "requested", plan_check: { committed_l: 15, remaining_l: 5, over_l: 5 } });
  });

  it("issues nothing beyond the plan until the Boss approves the extra (CQ-71)", async () => {
    const storekeeper = await login("storekeeper");
    const boss = await login("boss");
    const issue = (equipmentId: string, litres: number, occurredAt = at("18:30")) =>
      call("POST", "/fuel/movements", { token: storekeeper, body: { tank_id: "tank_main", kind: "issue", litres, equipment_id: equipmentId, occurred_at: occurredAt } });
    const issuedTo = (code: string) => api.runtime.db().fuelMovements.filter((m) => m.kind === "issue" && m.equipment_code === code && m.occurred_at >= at("00:00")).length;

    // TT 02 already had its 30 L.
    const tt02 = await issue(SEED_IDS.tt02, 10);
    expect(tt02.status).toBe(422);
    expect(problemOf(tt02)).toMatchObject({ code: "FUEL_BEYOND_PLAN", errors: [{ field: "litres", message: "Nothing left without the Boss's approval" }] });
    expect(issuedTo("TT 02")).toBe(1);

    // FL 01: 40 L of 50 issued; 60 L more waits for the Boss (frq_fl01_topup, 50 L beyond).
    expect(problemOf(await issue(SEED_IDS.fl01, 60)).errors).toEqual([{ field: "litres", message: "At most 10 L without the Boss's approval" }]);
    await call("POST", "/fuel-requests/frq_fl01_topup/approve", { token: boss, body: {} });
    const approved = await issue(SEED_IDS.fl01, 60);
    expect(approved.status, JSON.stringify(approved.body)).toBe(201);
    expect(FuelMovement.parse(approved.body).beyond_plan).toBe(true);
    expect(problemOf(await issue(SEED_IDS.fl01, 1)).code).toBe("FUEL_BEYOND_PLAN");

    // No fuel plan for the day: nothing flows.
    const noPlan = await issue(SEED_IDS.ex01, 10, new Date("2026-11-18T08:00:00+02:00").toISOString());
    expect(problemOf(noPlan)).toMatchObject({ code: "FUEL_BEYOND_PLAN", errors: [{ field: "litres", message: "No fuel plan for this day" }] });
  });

  it("records a top-up during a job only within the plan and the Boss's approvals (CQ-71)", async () => {
    const farai = await login("farai");
    // EX 02: 110 L allowed today, 40 L already topped up in the field.
    const over = await call("POST", `/deployments/${SEED_IDS.southDeployment}/fuel-added`, { token: farai, body: { litres: 80, occurred_at: at("18:40"), note: "Top-up" } });
    const within = await call("POST", `/deployments/${SEED_IDS.southDeployment}/fuel-added`, { token: farai, body: { litres: 20, occurred_at: at("18:40"), note: "Top-up" } });

    expect(problemOf(over)).toMatchObject({ code: "FUEL_BEYOND_PLAN", errors: [{ field: "litres", message: "At most 70 L without the Boss's approval" }] });
    expect(within.status, JSON.stringify(within.body)).toBe(200);
  });
});

describe("excavator task plan (ADD-48)", () => {
  it("shows EX 01's tasks to its operator and lets a Site manager change them inside the planned hours", async () => {
    const employee = await login("employee");
    const farai = await login("farai");
    const day = MyDay.parse((await call("GET", "/me/today", { token: employee })).body);
    const released = await call<{ id: string }>("POST", "/deployments", { token: farai, body: release() });
    const id = released.body.id;
    const set = await call("PUT", `/deployments/${id}/task-plan`, {
      token: farai,
      body: { tasks: [{ kind: "loading_tippers", from_at: at("19:30"), to_at: at("21:00") }, { kind: "other", other_text: "Clear the ramp", from_at: at("21:00"), to_at: at("22:00") }] },
    });
    const outside = await call("PUT", `/deployments/${id}/task-plan`, { token: farai, body: { tasks: [{ kind: "scraping", from_at: at("19:00"), to_at: at("20:00") }] } });
    const overlap = await call("PUT", `/deployments/${id}/task-plan`, {
      token: farai,
      body: { tasks: [{ kind: "scraping", from_at: at("19:30"), to_at: at("21:00") }, { kind: "stockpiling", from_at: at("20:30"), to_at: at("22:00") }] },
    });
    const byEmployee = await call("PUT", `/deployments/${id}/task-plan`, { token: employee, body: { tasks: [] } });

    expect(day.task_plan?.map((t) => t.kind)).toEqual(["scraping", "loading_tippers", "stockpiling"]);
    expect(released.status, JSON.stringify(released.body)).toBe(201);
    expect(DeploymentTaskPlan.parse(set.body)).toMatchObject({ set_by_name: "Farai Ncube", tasks: [{ kind: "loading_tippers" }, { kind: "other", other_text: "Clear the ramp" }] });
    expect(problemOf(outside).errors).toEqual([{ field: "tasks[0].from_at", message: "Before the planned start (19:30)" }]);
    expect(problemOf(overlap).errors).toEqual([{ field: "tasks[1].from_at", message: "Overlaps the task before" }]);
    expect(byEmployee.status).toBe(403);
  });
});
