import { CostEntry, FuelMachineRow, FuelMovement, ProfitAndLoss, ProblemDetails, ReportSummary } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SEED_IDS } from "./seed";
import { at, useMockApi, type CallResult } from "./test/harness";

/** Phases 3 and 4 of addons.md, the same cases as backend/tests/test_finance.py. */
const { call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const usd = (amount: string) => ({ amount, currency: "USD" as const });
const TODAY = "2026-11-26";
const period = "from=2026-11-25&to=2026-11-27";

describe("fuel issue estimate (ADD-26, CQ-61)", () => {
  it("works out the next refill and the output from the level after the issue", async () => {
    const token = await login("storekeeper");
    const res = await call("POST", "/fuel/movements", {
      token,
      // EX 01 had 100 L of its 110 L plan this morning: the last 10 L (ADD-58).
      body: { tank_id: "tank_main", kind: "issue", litres: 10, equipment_id: SEED_IDS.ex01, deployment_id: SEED_IDS.exampleDeployment, occurred_at: at("06:50"), level_after_l: 240 },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const e = FuelMovement.parse(res.body).issue_estimate;
    // EX 01: reserve 40 L; 4 km each way at 2 L/km; 1 h idle at 5 L/h; 20 L/h working.
    expect([e?.usable_l, e?.travel_l, e?.idle_l, e?.working_h, e?.expected_output_t]).toEqual([200, 16, 5, 9, 1288.8]);
    expect(e?.next_refill_at).toBe(new Date(Date.parse(at("06:50")) + 693 * 60_000).toISOString()); // + 11.55 h
  });
});

describe("fuel per machine (ADD-27, CQ-60)", () => {
  it("lists every machine with issued, received and field-recorded apart; section_id narrows it (ADD-37)", async () => {
    const token = await login("farai");
    const rows = z.array(FuelMachineRow).parse((await call("GET", "/fuel/machines", { token })).body);
    expect(rows.map((r) => r.equipment_code)).toEqual(expect.arrayContaining(["EX 01", "FL 01", "TT 01", "TT 02", "EX 02"]));
    expect(rows.find((r) => r.equipment_code === "TT 02")?.issued_l).toBe(30);
    const south = z.array(FuelMachineRow).parse((await call("GET", `/fuel/machines?section_id=${SEED_IDS.sectionSouth}`, { token })).body);
    expect(south.map((r) => r.equipment_code)).not.toContain("EX 01");
  });
});

describe("costs, profit and loss, reports (ADD-29…31, CQ-62…64)", () => {
  it("records costs, corrects them on read and counts cash once", async () => {
    const pm = await login("manager");
    const boss = await login("boss");
    const supervisor = await login("storekeeper");
    const hire = await call("POST", "/costs", { token: pm, body: { date: TODAY, category: "hire", description: "Bowser", amount: usd("90.00") } });
    const bySupervisor = await call("POST", "/costs", { token: supervisor, body: { date: TODAY, category: "other", description: "x", amount: usd("1.00") } });
    expect(problemOf(hire).errors).toEqual([{ field: "equipment_id", message: "Choose the machine or name the supplier" }]);
    expect(bySupervisor.status).toBe(403);

    const before = ProfitAndLoss.parse((await call("GET", `/reports/pnl?${period}`, { token: pm })).body);
    const linked = await call("POST", "/costs", {
      token: pm,
      body: { date: TODAY, category: "running", description: "EX 01 hydraulic hose", amount: usd("180.00"), cash_request_id: "cr_ex01_hose" },
    });
    const after = ProfitAndLoss.parse((await call("GET", `/reports/pnl?${period}`, { token: pm })).body);
    expect(before.income).toEqual(usd("2340.00"));
    expect(after.total_costs).toEqual(before.total_costs);
    expect(after.notes.some((n) => n.includes("counted once"))).toBe(true);

    const id = CostEntry.parse(linked.body).id;
    await call("POST", "/corrections", { token: pm, body: { target_type: "cost_entry", target_id: id, field: "amount", new_value: 175, reason: "Discount" } });
    const pending = (await call<{ items: { id: string }[] }>("GET", `/corrections?target_id=${id}`, { token: pm })).body.items[0];
    await call("POST", `/corrections/${pending?.id}/decision`, { token: boss, body: { decision: "accepted", note: "Checked" } });
    const costs = z.array(CostEntry).parse((await call("GET", `/costs?${period}`, { token: boss })).body);
    expect(costs.find((c) => c.id === id)).toMatchObject({ amount: usd("175.00"), corrected: true });
  });

  it("reports a period with each stage, fuel column and cash state apart", async () => {
    const boss = await login("boss");
    const report = ReportSummary.parse((await call("GET", `/reports/summary?${period}`, { token: boss })).body);
    expect(report.production.map((s) => s.stage)).toEqual(["excavated", "loaded_to_tipper", "stockpiled", "plant_fed", "processed", "gold_recovered"]);
    expect(report.equipment.length).toBeGreaterThan(0);
    expect((await call("GET", "/reports/summary?from=2026-11-26&to=2026-11-26", { token: boss })).status).toBe(422);
  });
});
