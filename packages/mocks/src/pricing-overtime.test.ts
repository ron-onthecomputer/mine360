import { ExecutiveSummary, FuelMovement, FuelPrice, FuelRequest, HireAgreementDetail, Paginated, ProblemDetails, TankStockValue } from "@mine360/schemas";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { SEED_IDS } from "./seed";
import { useMockApi, type CallResult } from "./test/harness";

/**
 * additions.md §L phases 14 and 16 (CQ-84, CQ-86): diesel prices, oldest delivery first; fuel beyond the
 * plan in USD; hire overtime terms; downtime as hire cost and tonnes. The same cases as
 * backend/tests/test_pricing_overtime.py. Seed day 26 Nov, now 19:00 Harare.
 */
const { call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const usd = (amount: string) => ({ amount, currency: "USD" as const });

describe("diesel prices and stock value (CQ-84)", () => {
  it("values each tank oldest delivery first; litres with no price are not recorded, never 0", async () => {
    const tanks = z.array(TankStockValue).parse((await call("GET", "/fuel/stock-value", { token: await login("manager") })).body);
    const main = tanks.find((t) => t.tank_id === "tank_main");
    const bowser = tanks.find((t) => t.tank_id === "tank_bowser");
    // 4 666 L came ten days ago at 1.52; 2 666 L went to the week's machines, 35 L to the dip count and
    // 340 L to today's: 1 625 L of it is left in front of the 6 000 L at 1.55.
    expect(main).toMatchObject({ book_balance_l: 7625, priced_l: 7625, unpriced_l: 0, value: usd("11770.00") });
    expect(main?.layers).toMatchObject([
      { litres: 1625, usd_per_l: "1.52", reference: "ZP-5371", verified: true, value: usd("2470.00") },
      { litres: 6000, usd_per_l: "1.55", reference: "ZP-5498", verified: false, value: usd("9300.00") },
    ]);
    expect(bowser).toMatchObject({ priced_l: 0, unpriced_l: 1450, value: usd("0.00"), layers: [{ usd_per_l: null, value: null }] });
  });

  it("values fuel beyond the plan at the oldest litres and applies the approval limits", async () => {
    const requests = Paginated(FuelRequest).parse((await call("GET", "/fuel-requests", { token: await login("boss") })).body).items;
    const topUp = requests.find((r) => r.id === "frq_fl01_topup");
    expect(topUp?.money_check).toMatchObject({
      value: usd("91.20"), usd_per_l: "1.5200", required: 1, limit_usd: usd("500.00"), approvals: [],
      basis: ["Oldest delivery first, from the main tank", "60 L at USD 1.52/L (invoice ZP-5371, Zuva Petroleum)"],
    });
    const big = FuelRequest.parse(
      (await call("POST", "/fuel-requests", { token: await login("farai"), body: { section_id: SEED_IDS.sectionNorth, equipment_id: "eq_ex01", litres: 300, reason: "Night shift", low_fuel: false } })).body,
    );
    const boss = await login("boss");
    const first = FuelRequest.parse((await call("POST", `/fuel-requests/${big.id}/approve`, { token: boss, body: {} })).body);
    const twice = await call("POST", `/fuel-requests/${big.id}/approve`, { token: boss, body: {}, key: "twice" });
    const summary = ExecutiveSummary.parse((await call("GET", "/executive/summary?from=2026-11-26&to=2026-11-27", { token: boss })).body);

    // 300 L at 1.52 is USD 456.00: one executive. EX 01 has 110 L planned, so it waits.
    expect(big.money_check).toMatchObject({ value: usd("456.00"), required: 1 });
    expect(first.state).toBe("approved");
    expect(problemOf(twice).code).toBe("SEQUENCE_VIOLATION");
    expect(summary.decisions.fuel_requests).toBe(1); // FL 01's top-up still waits
  });

  it("needs two executives above USD 500 and counts the request as waiting on the other one", async () => {
    const big = FuelRequest.parse(
      (await call("POST", "/fuel-requests", { token: await login("farai"), body: { section_id: SEED_IDS.sectionNorth, equipment_id: "eq_tt01", litres: 400, reason: "Long haul", low_fuel: false } })).body,
    );
    const boss = await login("boss");
    const first = FuelRequest.parse((await call("POST", `/fuel-requests/${big.id}/approve`, { token: boss, body: {} })).body);
    const mine = ExecutiveSummary.parse((await call("GET", "/executive/summary?from=2026-11-26&to=2026-11-27", { token: boss })).body);
    const done = FuelRequest.parse((await call("POST", `/fuel-requests/${big.id}/approve`, { token: await login("boss2"), body: {} })).body);

    expect(big.money_check).toMatchObject({ value: usd("608.00"), required: 2 });
    expect(first).toMatchObject({ state: "requested", money_check: { approvals: [{ by_name: "Simba Mutasa" }] } });
    expect(mine.decisions.fuel_requests).toBe(1);
    expect(done).toMatchObject({ state: "approved", decided_by_name: "Ruvimbo Sithole" });
  });

  it("records a delivery's price; the cashier, never the recorder, verifies it", async () => {
    const storekeeper = await login("storekeeper");
    const delivery = FuelMovement.parse(
      (await call("POST", "/fuel/movements", { token: storekeeper, body: { tank_id: "tank_bowser", kind: "delivery", litres: 500, occurred_at: "2026-11-26T15:00:00Z", price: { kind: "quotation", supplier: "Zuva Petroleum", reference: "Q-77", document_date: "2026-11-25", usd_per_l: "1.60" } } })).body,
    );
    const invoice = FuelPrice.parse((await call("POST", `/fuel/movements/${delivery.id}/prices`, { token: storekeeper, body: { kind: "invoice", supplier: "Zuva Petroleum", reference: "ZP-5520", document_date: "2026-11-26", usd_per_l: "1.58" } })).body);
    const onIssue = await call("POST", "/fuel/movements/fm_ex01/prices", { token: storekeeper, body: { kind: "invoice", supplier: "Z", reference: "x", document_date: "2026-11-26", usd_per_l: "1" } });
    const selfCheck = await call("POST", `/fuel/prices/${invoice.id}/verify`, { token: storekeeper });
    const verified = FuelPrice.parse((await call("POST", `/fuel/prices/${invoice.id}/verify`, { token: await login("cashier") })).body);
    const bowser = z.array(TankStockValue).parse((await call("GET", "/fuel/stock-value", { token: storekeeper })).body).find((t) => t.tank_id === "tank_bowser");

    expect(delivery.prices).toMatchObject([{ kind: "quotation", usd_per_l: "1.6", recorded_by_name: "Chipo Sibanda" }]);
    expect(problemOf(onIssue).errors).toEqual([{ field: "movement_id", message: "Not a delivery" }]);
    expect(selfCheck.status).toBe(403);
    expect(verified).toMatchObject({ verified_by_name: "Nyasha Gumbo" });
    // The invoice wins over the quotation; the difference stays visible in the delivery's prices.
    expect(bowser?.layers.at(-1)).toMatchObject({ litres: 500, usd_per_l: "1.58", price_kind: "invoice", verified: true, value: usd("790.00") });
  });
});

describe("hire overtime terms and downtime (CQ-86)", () => {
  it("charges hours beyond the included hours at the agreed multiple, rounded as agreed", async () => {
    const manager = await login("manager");
    const farai = await login("farai");
    const entry = HireAgreementDetail.parse(
      (await call("POST", "/hire-agreements/hire_fl01/time-entries", { token: farai, body: { date: "2026-11-26", working_h: 9.2, standby_h: 0, breakdown_h: 0 } })).body,
    ).entries.find((e) => e.date === "2026-11-26");
    const both = await call("POST", "/hire-agreements/hire_fl01/overtime-terms", { token: manager, body: { effective_from: "2026-11-26", included_hours_per_day: 8, hours_basis: "working", overtime_rate: "60", multiplier: 1.5, rounding: "none" } });
    const later = HireAgreementDetail.parse(
      (await call("POST", "/hire-agreements/hire_fl01/overtime-terms", { token: manager, body: { effective_from: "2026-11-26", included_hours_per_day: 9, hours_basis: "working", overtime_rate: "60", rounding: "hour" }, key: "later" })).body,
    );

    // Terms from the start: 8 h included on chargeable time, 1.5 × USD 45 = 67.50, rounded up to the half hour.
    // 7.7 h × 45 + 1.5 h × 67.50.
    expect(entry).toMatchObject({ overtime_h: 1.5, cost: usd("447.75") });
    expect(entry?.basis.at(-1)).toBe("Overtime: 1.5 h of chargeable time beyond 8 h at 1.5 × the hourly rate (USD 67.50) (terms from 2026-11-16)");
    expect(problemOf(both).errors?.[0]?.field).toBe("overtime_rate");
    // The newest terms in force that day: 0.2 h beyond 9 h, rounded up to 1 h at USD 60.
    expect(later.entries.find((e) => e.date === "2026-11-26")).toMatchObject({ overtime_h: 1, cost: usd("429.00") });
    expect(later.overtime_terms).toHaveLength(2);
    // Earlier days keep their own terms: 7 h + half of 2 h standby = 8 h, no overtime.
    expect(later.entries.find((e) => e.date === "2026-11-24")).toMatchObject({ overtime_h: 0, cost: usd("360.00") });
  });

  it("estimates a resolved stoppage as chargeable hire cost and tonnes lost, apart", async () => {
    const farai = await login("farai");
    const report = async (equipment_id: string, kind: string, occurred_at: string) =>
      z.object({ id: z.string() }).parse((await call("POST", "/problem-reports", { token: farai, body: { client_id: crypto.randomUUID(), kind, equipment_id, description: "Stopped", occurred_at } })).body);
    const ex01 = await report("eq_ex01", "breakdown", "2026-11-26T09:00:00Z"); // 11:00 Harare, inside EX 01's 08:15–13:15
    const fl01 = await report("eq_fl01", "problem", "2026-11-26T15:00:00Z");
    for (const p of [ex01, fl01]) await call("POST", `/problem-reports/${p.id}/resolve`, { token: await login("manager"), body: { note: "Fixed" } });
    const summary = ExecutiveSummary.parse((await call("GET", "/executive/summary?from=2026-11-26&to=2026-11-27", { token: await login("boss") })).body);
    const item = (id: string) => summary.losses.items.find((i) => i.id === id);

    // Now is 19:00 Harare: EX 01 was down 8 h, at 576 t over 4 h planned working.
    expect(item(ex01.id)?.downtime).toMatchObject({
      hours: 8, hire_cost: null, hire_basis: ["Not a hired machine: no hire charge"], tonnes_lost: 1152,
      tonnes_basis: ["8 h × 144 t/h expected (576 t over 4 h planned working)", "Estimate: tonnes, not a dollar loss"],
    });
    // FL 01 is hired: a stoppage that is not a breakdown is standby at 50 %: 2 h × 0.5 × USD 45.
    expect(item(fl01.id)?.downtime).toMatchObject({ hours: 2, hire_cost: usd("45.00"), hire_basis: ["2 h down, standby at 50 % under CPH-HA-2026-031: 1 h × USD 45.00"] });
    expect(summary.losses).toMatchObject({ hire_cost_while_down: usd("45.00") });
  });
});
