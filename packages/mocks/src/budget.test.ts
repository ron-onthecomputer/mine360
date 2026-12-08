import { BudgetPlan, CashRequest, Paginated, ProblemDetails } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { SEED_IDS } from "./seed";
import { useMockApi, type CallResult } from "./test/harness";

/** Phase 3 of addons-4.md (ADD-38, ADD-39): the same cases as backend/tests/test_budget.py. Seed day 26 Nov. */
const { call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const usd = (amount: string) => ({ amount, currency: "USD" as const });
const cash = (category: string, amount: string, purpose = "Test") => ({ section_id: SEED_IDS.sectionNorth, purpose, amount: usd(amount), category });

async function plans(token: string) {
  return Paginated(BudgetPlan).parse((await call("GET", "/budget-plans", { token })).body).items;
}

describe("weekly budget plan (ADD-38)", () => {
  it("shows the week's plan with what each approved line has spent and has left", async () => {
    const boss = await login("boss");
    const [week] = await plans(boss);
    expect(week).toMatchObject({ starts_on: "2026-11-23", ends_on: "2026-11-29", created_by_name: "Tatenda Moyo" });
    const byCategory = Object.fromEntries((week?.lines ?? []).map((l) => [l.category, l]));
    expect(byCategory.parts).toMatchObject({ state: "approved", amount: usd("400.00"), spent: usd("390.00"), remaining: usd("10.00") });
    expect(byCategory.fuel).toMatchObject({ state: "approved", spent: usd("0.00"), remaining: usd("2000.00") });
    expect(byCategory.ppe).toMatchObject({ state: "pending", remaining: null });
    expect(byCategory.transport).toMatchObject({ state: "rejected", decision_note: "Use the site truck for collections" });
  });

  it("lets a Site manager plan a week, refusing overlaps and repeated categories", async () => {
    const manager = await login("manager");
    const body = { starts_on: "2026-11-30", ends_on: "2026-12-06", currency: "USD", lines: [{ category: "fuel", amount: usd("1800.00") }, { category: "food", amount: usd("250.00") }] };
    const plan = await call("POST", "/budget-plans", { token: manager, body });
    const overlap = await call("POST", "/budget-plans", { token: manager, body: { ...body, starts_on: "2026-12-02", ends_on: "2026-12-08" } });
    const twice = await call("POST", "/budget-plans", {
      token: manager,
      body: { ...body, starts_on: "2026-12-07", ends_on: "2026-12-13", lines: [{ category: "fuel", amount: usd("1.00") }, { category: "fuel", amount: usd("2.00") }] },
    });
    const tooLong = await call("POST", "/budget-plans", { token: manager, body: { ...body, starts_on: "2026-12-07", ends_on: "2027-01-31" } });

    expect(plan.status, JSON.stringify(plan.body)).toBe(201);
    expect(BudgetPlan.parse(plan.body).lines.map((l) => [l.category, l.state])).toEqual([["fuel", "pending"], ["food", "pending"]]);
    expect(problemOf(overlap).errors).toEqual([{ field: "starts_on", message: "Overlaps the plan for 30 Nov–6 Dec" }]);
    expect(problemOf(twice).errors).toEqual([{ field: "lines[1].category", message: "Already in this plan" }]);
    expect(problemOf(tooLong).errors).toEqual([{ field: "ends_on", message: "At most 31 days" }]);
  });

  it("lets only the Boss decide a line; a rejection needs a reason; a rejected line can be proposed again", async () => {
    const boss = await login("boss");
    const manager = await login("manager");
    const byManager = await call("POST", "/budget-plans/bp_week/lines/bl_ppe/decision", { token: manager, body: { decision: "approved" } });
    const noReason = await call("POST", "/budget-plans/bp_week/lines/bl_ppe/decision", { token: boss, body: { decision: "rejected" } });
    const approved = await call("POST", "/budget-plans/bp_week/lines/bl_ppe/decision", { token: boss, body: { decision: "approved" } });
    const again = await call("POST", "/budget-plans/bp_week/lines/bl_ppe/decision", { token: boss, body: { decision: "rejected", note: "Changed my mind" } });
    const duplicate = await call("POST", "/budget-plans/bp_week/lines", { token: manager, body: { category: "fuel", amount: usd("100.00") } });
    const transport = await call("POST", "/budget-plans/bp_week/lines", { token: manager, body: { category: "transport", amount: usd("60.00") } });

    expect(byManager.status).toBe(403);
    expect(problemOf(noReason).errors).toEqual([{ field: "note", message: "A reason is required" }]);
    expect(BudgetPlan.parse(approved.body).lines.find((l) => l.id === "bl_ppe")).toMatchObject({ state: "approved", decided_by_name: "Simba Mutasa" });
    expect(again.status).toBe(409);
    expect(problemOf(duplicate).errors).toEqual([{ field: "category", message: "Fuel already has an approved line" }]);
    const lines = BudgetPlan.parse(transport.body).lines.filter((l) => l.category === "transport");
    expect(lines.map((l) => l.state)).toEqual(["rejected", "pending"]); // the history stays
  });
});

describe("cash against the budget (ADD-39)", () => {
  it("approves cash within the remaining budget at once, as the System", async () => {
    const farai = await login("farai");
    const res = await call("POST", "/cash-requests", { token: farai, body: cash("fuel", "800.00", "Diesel for the week") });
    const request = CashRequest.parse(res.body);

    expect(res.status).toBe(201);
    expect(request).toMatchObject({
      state: "approved",
      category: "fuel",
      budget_check: { within: true, budget: usd("2000.00"), spent: usd("0.00"), remaining: usd("2000.00"), overrun: null, starts_on: "2026-11-23", ends_on: "2026-11-29" },
    });
    expect(request.events.map((e) => [e.kind, e.actor_name, e.note])).toEqual([
      ["requested", "Farai Ncube", null],
      ["approved", "System", "Within budget (Fuel, 23–29 Nov)"],
    ]);
    const fuel = (await plans(farai))[0]?.lines.find((l) => l.category === "fuel");
    expect(fuel).toMatchObject({ spent: usd("800.00"), remaining: usd("1200.00") });
  });

  it("sends cash over the remaining budget to the Boss with the overrun, and the Boss's approval counts as spent", async () => {
    const farai = await login("farai");
    const boss = await login("boss");
    const manager = await login("manager");
    const over = CashRequest.parse((await call("POST", "/cash-requests", { token: farai, body: cash("parts", "50.00", "Filters") })).body);

    expect(over).toMatchObject({ state: "requested", budget_check: { within: false, remaining: usd("10.00"), overrun: usd("40.00") } });
    expect((await call("POST", `/cash-requests/${over.id}/approve`, { token: manager, body: {} })).status).toBe(403); // INV-20
    expect((await call("POST", `/cash-requests/${over.id}/approve`, { token: boss, body: {} })).status).toBe(200);
    const parts = (await plans(boss))[0]?.lines.find((l) => l.category === "parts");
    expect(parts).toMatchObject({ spent: usd("440.00"), remaining: usd("-40.00") });
  });

  it("sends cash with no approved budget line to the Boss: a pending or rejected line is not budget", async () => {
    const farai = await login("farai");
    const ppe = CashRequest.parse((await call("POST", "/cash-requests", { token: farai, body: cash("ppe", "20.00") })).body);
    const transport = CashRequest.parse((await call("POST", "/cash-requests", { token: farai, body: cash("transport", "20.00") })).body);

    expect(ppe).toMatchObject({ state: "requested", budget_check: { within: false, budget: null, line_id: null, overrun: usd("20.00") } });
    expect(transport.state).toBe("requested");
  });

  it("requires a category", async () => {
    const farai = await login("farai");
    const res = await call("POST", "/cash-requests", { token: farai, body: { section_id: SEED_IDS.sectionNorth, purpose: "x", amount: usd("5.00") } });
    expect(problemOf(res).errors).toEqual([expect.objectContaining({ field: "category" })]);
  });
});
