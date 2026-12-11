import { KitchenDay, KitchenItem, KitchenMealPlan, Paginated, ProblemDetails } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { useMockApi, type CallResult } from "./test/harness";

/** additions.md Phase 7 (CQ-77): the same cases as backend/tests/test_kitchen.py. Seed day 26 Nov, now 19:00. */
const { call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const DAY = "2026-11-26";
const YESTERDAY = "2026-11-25";

async function day(token: string, date = DAY) {
  return KitchenDay.parse((await call("GET", `/kitchen/day?date=${date}`, { token })).body);
}

describe("kitchen stores (ADD-72)", () => {
  it("works out each item's balance from the ledger: count, receipts in, issues out", async () => {
    const manager = await login("manager");
    const items = Paginated(KitchenItem).parse((await call("GET", "/kitchen/items", { token: manager })).body).items;
    const balance = Object.fromEntries(items.map((i) => [i.name, i.balance]));
    expect(balance).toEqual({ Beef: 9, Cabbage: 14, "Cooking oil": 9, "Mealie meal": 40, "Tea leaves": 6 });
    expect(items.find((i) => i.name === "Cabbage")?.unit_price).toBeNull();
  });

  it("records a receipt and a count; refuses an issue beyond the stock and a future day", async () => {
    const manager = await login("manager");
    const receipt = await call("POST", "/kitchen/movements", { token: manager, body: { item_id: "ki_beef", kind: "receipt", quantity: 3, date: DAY, note: "Butcher delivery" } });
    const tooMuch = await call("POST", "/kitchen/movements", { token: manager, body: { item_id: "ki_oil", kind: "issue", quantity: 50, date: DAY } });
    const future = await call("POST", "/kitchen/movements", { token: manager, body: { item_id: "ki_oil", kind: "count", quantity: 8, date: "2026-11-27" } });
    await call("POST", "/kitchen/movements", { token: manager, body: { item_id: "ki_oil", kind: "count", quantity: 8, date: DAY, note: "Weekly count" } });
    const boss = await call("POST", "/kitchen/movements", { token: await login("boss"), body: { item_id: "ki_oil", kind: "receipt", quantity: 1, date: DAY } });
    const items = Paginated(KitchenItem).parse((await call("GET", "/kitchen/items", { token: manager })).body).items;

    expect(receipt.status).toBe(201);
    expect(problemOf(tooMuch).errors).toEqual([{ field: "quantity", message: "Only 9 L in stock" }]);
    expect(problemOf(future).errors?.[0]?.field).toBe("date");
    expect(boss.status).toBe(403);
    expect(items.find((i) => i.id === "ki_beef")?.balance).toBe(12);
    expect(items.find((i) => i.id === "ki_oil")?.balance).toBe(8);
  });
});

describe("kitchen plan (ADD-71)", () => {
  it("counts each person once, shows stock, shortages and the cost of the priced items", async () => {
    const boss = await login("boss");
    const d = await day(boss);
    const lunch = d.plans.find((p) => p.id === "mp_today_lunch") as KitchenMealPlan;
    expect(d.crew_expected).toBe(7);
    expect(d.crew_basis).toEqual(["7 marked present or late", "0 more on the day's work schedule (releases, crew list, tasks), not yet marked", "Each person is counted once"]);
    expect(lunch.headcount).toMatchObject({ crew: d.crew_expected, visitors: 2, contractors: 1, total: d.crew_expected + 3 });
    // 10 kg × 0.95 + 10 kg × 6.50 + 1 L × 2.40; cabbage has no price and is left out, never 0.
    expect(lunch.estimated_cost).toEqual({ amount: "76.90", currency: "USD" });
    expect(lunch.unpriced).toEqual(["Cabbage"]);
    expect(lunch.shortages).toEqual(["Beef: 1 kg short"]);
    expect(lunch.ingredients.find((i) => i.item.id === "ki_beef")).toMatchObject({ available: 9, short: 1 });
    expect(lunch.status).toBe("planned");

    const supper = (await day(boss, YESTERDAY)).plans[0];
    expect(supper).toMatchObject({ status: "served", unusual_waste: false, actuals: { served: 17, reason: "One worker left early" } });
  });

  it("refuses to issue when short; issues once the stock is in; actuals need a reason when served differs", async () => {
    const manager = await login("manager");
    const short = await call("POST", "/kitchen/meal-plans/mp_today_lunch/issue", { token: manager });
    const early = await call("POST", "/kitchen/meal-plans/mp_today_lunch/actuals", { token: manager, body: { served: 20, leftover_portions: 0, waste_kg: 0 } });
    await call("POST", "/kitchen/movements", { token: manager, body: { item_id: "ki_beef", kind: "receipt", quantity: 2, date: DAY } });
    const issued = await call("POST", "/kitchen/meal-plans/mp_today_lunch/issue", { token: manager });
    const twice = await call("POST", "/kitchen/meal-plans/mp_today_lunch/issue", { token: manager, key: "again" });
    // additions.md §L: the kitchen confirms receipt before the meal is recorded.
    const unconfirmed = await call("POST", "/kitchen/meal-plans/mp_today_lunch/actuals", { token: manager, body: { served: 20, leftover_portions: 0, waste_kg: 0 }, key: "unconfirmed" });
    const received = await call("POST", "/kitchen/meal-plans/mp_today_lunch/receive", { token: await login("cook"), body: {} });
    const noReason = await call("POST", "/kitchen/meal-plans/mp_today_lunch/actuals", { token: manager, body: { served: 16, leftover_portions: 4, waste_kg: 1.5 } });
    const served = await call("POST", "/kitchen/meal-plans/mp_today_lunch/actuals", { token: manager, body: { served: 16, leftover_portions: 4, waste_kg: 1.5, reason: "Four went to the wash plant early" } });
    const items = Paginated(KitchenItem).parse((await call("GET", "/kitchen/items", { token: manager })).body).items;

    expect(problemOf(short)).toMatchObject({ code: "SEQUENCE_VIOLATION", detail: "Not enough in stock: Beef: 1 kg short." });
    expect(problemOf(early).code).toBe("SEQUENCE_VIOLATION");
    expect(KitchenMealPlan.parse(issued.body)).toMatchObject({ status: "issued", issued_by_name: "Tatenda Moyo", shortages: [] });
    expect(problemOf(twice).code).toBe("SEQUENCE_VIOLATION");
    expect(problemOf(unconfirmed).detail).toMatch(/reached the kitchen/);
    expect(KitchenMealPlan.parse(received.body)).toMatchObject({ status: "received", received_by_name: "Rudo Chikwanha" });
    expect(problemOf(noReason).errors).toEqual([{ field: "reason", message: "Served differs from the 20 planned: say why" }]);
    // 4 of 20 left over is 20 %: unusual waste.
    expect(KitchenMealPlan.parse(served.body)).toMatchObject({ status: "served", unusual_waste: true });
    expect(items.find((i) => i.id === "ki_beef")?.balance).toBe(1);
  });

  it("plans one meal per date and meal; an unknown item is refused on its field", async () => {
    const manager = await login("manager");
    const body = { date: DAY, meal: "supper", visitors: 0, contractors: 0, planned_portions: 18, menu: "Rice and beans", cook_name: "Mai Chipo (cook)", ingredients: [{ item_id: "ki_mealie", quantity: 5 }] };
    const made = await call("POST", "/kitchen/meal-plans", { token: manager, body });
    const again = await call("POST", "/kitchen/meal-plans", { token: manager, body, key: "again" });
    const bad = await call("POST", "/kitchen/meal-plans", { token: manager, body: { ...body, meal: "breakfast", ingredients: [{ item_id: "nope", quantity: 1 }] } });
    expect(KitchenMealPlan.parse(made.body)).toMatchObject({ meal: "supper", planned_by_name: "Tatenda Moyo", estimated_cost: { amount: "4.75" } });
    expect(problemOf(again).errors?.[0]?.field).toBe("meal");
    expect(problemOf(bad).errors).toEqual([{ field: "ingredients[0].item_id", message: "No such item" }]);
  });
});

describe("the cook and the stores (additions.md §L, CQ-85)", () => {
  it("lets the storekeeper receive and issue, the cook confirm and record use, and nobody else", async () => {
    const cook = await login("cook");
    const storekeeper = await login("storekeeper");
    const receipt = await call("POST", "/kitchen/movements", { token: storekeeper, body: { item_id: "ki_beef", kind: "receipt", quantity: 2, date: DAY } });
    const cookReceipt = await call("POST", "/kitchen/movements", { token: cook, body: { item_id: "ki_beef", kind: "receipt", quantity: 2, date: DAY } });
    const early = await call("POST", "/kitchen/meal-plans/mp_today_lunch/receive", { token: cook, body: {} });
    const issued = await call("POST", "/kitchen/meal-plans/mp_today_lunch/issue", { token: storekeeper });
    const cookIssue = await call("POST", "/kitchen/meal-plans/mp_today_lunch/issue", { token: cook, key: "cook" });
    const received = await call("POST", "/kitchen/meal-plans/mp_today_lunch/receive", { token: cook, body: { note: "All there" } });
    const tooMuch = await call("POST", "/kitchen/meal-plans/mp_today_lunch/actuals", { token: cook, body: { served: 20, leftover_portions: 0, waste_kg: 0.5, ingredients_used: [{ item_id: "ki_beef", quantity: 11 }] } });
    const served = await call("POST", "/kitchen/meal-plans/mp_today_lunch/actuals", { token: cook, body: { served: 20, leftover_portions: 0, waste_kg: 0.5, ingredients_used: [{ item_id: "ki_beef", quantity: 9.5 }] }, key: "ok" });
    const byEmployee = await call("GET", "/kitchen/day", { token: await login("employee") });

    expect(receipt.status).toBe(201);
    expect(cookReceipt.status).toBe(403);
    expect(problemOf(early).code).toBe("SEQUENCE_VIOLATION");
    expect(KitchenMealPlan.parse(issued.body)).toMatchObject({ status: "issued", issued_by_name: "Chipo Sibanda" });
    expect(cookIssue.status).toBe(403);
    expect(KitchenMealPlan.parse(received.body)).toMatchObject({ status: "received", received_by_name: "Rudo Chikwanha", receipt_note: "All there" });
    expect(problemOf(tooMuch).errors).toEqual([{ field: "ingredients_used[0].quantity", message: "At most the 10 issued" }]);
    expect(KitchenMealPlan.parse(served.body)).toMatchObject({ status: "served", actuals: { recorded_by_name: "Rudo Chikwanha", ingredients_used: [{ item_id: "ki_beef", quantity: 9.5 }] } });
    expect(byEmployee.status).toBe(403);
  });
});
