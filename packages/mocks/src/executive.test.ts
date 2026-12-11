import { ExecutiveSummary, ExecutiveTrend, MachineDay, ProblemDetails, ReportSummary } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { useMockApi } from "./test/harness";

/** Phase 6 of addons-4.md: the same cases as backend/tests/test_executive.py. Seed day 26 Nov. */
const { call, login } = useMockApi();
const DAY = "from=2026-11-26&to=2026-11-27";
const usd = (amount: string) => ({ amount, currency: "USD" });

async function summary(token: string, period = DAY) {
  return ExecutiveSummary.parse((await call("GET", `/executive/summary?${period}`, { token })).body);
}

describe("executive summary (ADD-54, ADD-56, ADD-58)", () => {
  it("keeps planned, issued, field and estimated litres apart, and nothing went beyond the plan", async () => {
    const day = await summary(await login("boss"));

    // ADD-58 (CQ-71): every seeded issue is within the plan, so nothing is beyond it.
    expect(day.fuel).toMatchObject({ planned_l: 440, issued_l: 340, field_recorded_l: 40, beyond_plan_l: 0, planned_t_per_l: 2.05, actual_t_per_l: 1.94, baseline_t_per_l: 2 });
  });

  it("splits cash approved within the budget (System) from cash the Boss approved outside it", async () => {
    const { cash } = await summary(await login("boss"));

    expect(cash).toMatchObject({ within_plan: usd("200.00"), outside_plan: usd("25.00"), waiting: { count: 2, amount: usd("2545.00") } });
    // INV-17: each state its own figure, the unexplained balance always there.
    expect(cash).toMatchObject({ released: usd("200.00"), verified: usd("180.00"), returned: usd("20.00"), unexplained: usd("0.00") });
    expect(cash.categories.find((c) => c.category === "fuel")).toEqual({ category: "fuel", budget: usd("2000.00"), within_plan: usd("0.00"), outside_plan: usd("0.00"), waiting: usd("2500.00") });
    expect(cash.categories.find((c) => c.category === "transport")).toMatchObject({ budget: null, outside_plan: usd("25.00") });
  });

  it("shows every stage per section, the plan and the trip estimate apart (INV-11, INV-16)", async () => {
    const { output } = await summary(await login("boss"));

    expect(output.expected_t).toMatchObject({ kind: "expected", value: 900 });
    expect(output.expected_gold_g).toMatchObject({ kind: "expected", value: 60 });
    expect(output.stockpile_t).toMatchObject({ kind: "count_estimate", value: 659.88 });
    expect(output.stages.find((s) => s.stage === "loaded_to_tipper")?.quantity).toBeNull();
    expect(output.stages.find((s) => s.stage === "gold_recovered")).toEqual({ stage: "gold_recovered", unit: "g", quantity: 36 });
    expect(output.by_section.map((s) => s.section)).toEqual(["North pit", "Wash plant", "Not assigned to a section"]);
    expect(output.by_section[0]?.stages.find((s) => s.stage === "excavated")?.quantity).toBe(520);
  });

  it("counts problems by section and what waits for the Boss", async () => {
    const day = await summary(await login("boss"));

    expect(day.problems).toEqual([{ section: { id: "sec_north", name: "North pit" }, open: 1, critical_open: 0, resolved: 0 }]);
    expect(day.decisions).toEqual({ budget_lines: 1, cash_requests: 2, fuel_requests: 1, cash_waiting_on_others: 0, pay_runs: 1 });
    expect(day.attendance).toEqual({ present: 6, late: 1, absent: 1, leave: 0 });
  });

  it("fills steps 4 and 5 with losses, hire, kitchen and payroll from their records (additions.md Phase 10)", async () => {
    const day = await summary(await login("boss"));

    expect(day.losses).toMatchObject({ downtime_min: 0, open: 1, open_without_owner: 0 });
    expect(day.losses.items[0]).toMatchObject({ equipment_code: "TT 02", status: "open", cause: "Puncture from a sharp rock on the north haul road", owner_name: "Farai Ncube", duration_min: null });
    // Hire time is recorded for earlier days; the supplier's balance is to date.
    expect(day.hire).toMatchObject({ agreements: 1, productive_h: 0, cost_incurred: usd("0.00"), balance: usd("160.00"), unverified_days: 0, other_currency: 0 });
    expect(day.kitchen).toEqual({ meals_planned: 1, meals_served: 0, portions_planned: 20, served: 0, estimated_cost: usd("76.90"), unpriced_items: ["Cabbage"], meals_short: 1, unusual_waste_meals: 0 });
    expect(day.payroll).toEqual({ runs_waiting: 1, due: usd("113.07"), paid: usd("0.00"), outstanding: usd("113.07"), employees_without_terms: 4 });
  });

  it("is for the Boss only, and checks the period", async () => {
    const boss = await login("boss");
    const manager = await login("manager");

    expect((await call("GET", `/executive/summary?${DAY}`, { token: manager })).status).toBe(403);
    const empty = await call("GET", "/executive/summary?from=2026-11-26&to=2026-11-26", { token: boss });
    expect(ProblemDetails.parse(empty.body).errors).toEqual([{ field: "to", message: "Must be after from" }]);
  });

  it("extends the period report with the plan and the budget (ADD-56, ADD-58)", async () => {
    const report = ReportSummary.parse((await call("GET", `/reports/summary?${DAY}`, { token: await login("boss") })).body);

    expect(report.fuel).toMatchObject({ planned_l: 440, beyond_plan_l: 0 });
    expect(report.cash).toMatchObject({ within_plan: usd("200.00"), outside_plan: usd("25.00") });
  });
});

describe("machine responsibility (ADD-55)", () => {
  it("names who ran each machine, from the release or the crew list, and says when nobody is recorded", async () => {
    const day = MachineDay.parse((await call("GET", "/executive/machines?date=2026-11-26", { token: await login("boss") })).body);
    const row = (code: string) => day.rows.find((r) => r.equipment.code === code);

    expect(row("EX 01")).toMatchObject({
      people: [{ name: "Tinashe Dube", source: "release" }], hours_worked: 4.8, fuel_issued_l: 100, fuel_planned_l: 110, expected_t: 576, measured_t: 520,
    });
    expect(row("TT 01")?.people).toEqual([{ id: "usr_kuda", name: "Kudakwashe Marufu", source: "crew_list" }]);
    expect(row("TT 02")).toMatchObject({ used: true, people: [] });
    expect(row("WP 01")).toMatchObject({ equipment: { category: "wash_plant" }, plant_fed_t: 520 });
    expect(row("GEN 01")).toMatchObject({ used: false, fuel_planned_l: 20 });
  });
});

describe("trends (ADD-54)", () => {
  it("gives each day planned and issued fuel and the measured output, from the week's history", async () => {
    const trend = ExecutiveTrend.parse((await call("GET", "/executive/trend?from=2026-11-20&to=2026-11-27", { token: await login("boss") })).body);
    const day = (date: string) => trend.days.find((d) => d.date === date);

    expect(trend.days.map((d) => d.date)).toEqual(["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]);
    // Six days ago: 465 L planned, 435 L issued (every issue within the plan, ADD-58).
    expect(day("2026-11-20")).toEqual({ date: "2026-11-20", fuel_planned_l: 465, fuel_issued_l: 435, stockpiled_t: 440, processed_t: 425, gold_g: 27 });
    expect(day("2026-11-25")).toMatchObject({ fuel_planned_l: 465, stockpiled_t: 470, processed_t: 455, gold_g: 31 });
    expect(day("2026-11-26")).toMatchObject({ fuel_planned_l: 440, fuel_issued_l: 340, stockpiled_t: 520, processed_t: 500, gold_g: 36 });
    for (const d of trend.days) expect(d.fuel_issued_l).toBeLessThanOrEqual(d.fuel_planned_l ?? 0);
  });

  it("checks the period", async () => {
    const boss = await login("boss");
    expect((await call("GET", "/executive/trend?from=2026-11-26&to=2026-11-26", { token: boss })).status).toBe(422);
    expect((await call("GET", "/executive/trend?from=2026-01-01&to=2026-11-26", { token: boss })).status).toBe(422);
    expect((await call("GET", "/executive/trend?from=2026-11-20&to=2026-11-27", { token: await login("manager") })).status).toBe(403);
  });
});
