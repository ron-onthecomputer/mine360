import { ConfirmKitchenReceiptRequest, CreateKitchenItemRequest, CreateKitchenMealPlanRequest, CreateKitchenMovementRequest, IsoDate, money, RecordKitchenActualsRequest } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { harareDate } from "../clock";
import { paginate } from "../helpers";
import { itemBalance, itemView, kitchenDay, mealPlanView, movementView, type MockMealPlan } from "../kitchen";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { MockDb } from "../types";

const READERS = ["kitchen.manage", "executive.view", "kitchen.stores", "kitchen.cook"] as const;
// additions.md §L (CQ-85): the storekeeper receives and issues store stock; the cook plans meal needs,
// confirms receipt into the kitchen and records use. The Site manager may do all of it.
const STORES = ["kitchen.manage", "kitchen.stores"] as const;
const COOK = ["kitchen.manage", "kitchen.cook"] as const;

function findPlan(db: MockDb, id: string): MockMealPlan {
  const plan = db.kitchenMealPlans.find((p) => p.id === id);
  if (!plan) throw notFound("Meal plan");
  return plan;
}

/** additions.md Phase 7 (CQ-77): kitchen stores (ADD-72) and meal plans (ADD-71). */
export function kitchenHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/kitchen/items", { permission: [...READERS] }, ({ ctx, url }) => {
      const db = ctx.db();
      const items = db.kitchenItems.filter((i) => i.active).sort((a, b) => a.name.localeCompare(b.name)).map((i) => itemView(db, i));
      return ok(paginate(items, url));
    }),

    r.post("/kitchen/items", { permission: "kitchen.manage" }, ({ ctx, body }) => {
      const db = ctx.db();
      const input = parseBody(CreateKitchenItemRequest, body);
      const name = input.name.trim();
      if (db.kitchenItems.some((i) => i.active && i.name.toLowerCase() === name.toLowerCase())) {
        throw problem("VALIDATION_ERROR", "That item exists.", [{ field: "name", message: `${name} is already a kitchen item` }]);
      }
      if (input.unit_price !== undefined && Number(input.unit_price) <= 0) throw problem("VALIDATION_ERROR", "More than 0.", [{ field: "unit_price", message: "More than 0, or leave it empty" }]);
      const item = {
        id: ctx.newId("ki"), name, unit: input.unit.trim(), active: true,
        unit_price: input.unit_price !== undefined ? money(Number(input.unit_price).toFixed(2), input.currency ?? "USD") : null,
      };
      db.kitchenItems.push(item);
      return created(itemView(db, item));
    }),

    r.get("/kitchen/movements", { permission: [...READERS] }, ({ ctx, url }) => {
      const db = ctx.db();
      const itemId = url.searchParams.get("item_id");
      const items = db.kitchenMovements
        .filter((m) => itemId === null || m.item_id === itemId)
        .sort((a, b) => b.date.localeCompare(a.date) || b.recorded_at.localeCompare(a.recorded_at))
        .map((m) => movementView(db, m));
      return ok(paginate(items, url));
    }),

    // ADD-72: receipts in, issues out, counts; nothing is edited in place.
    r.post("/kitchen/movements", { permission: [...STORES] }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateKitchenMovementRequest, body);
      const item = db.kitchenItems.find((i) => i.id === input.item_id && i.active);
      if (!item) throw problem("VALIDATION_ERROR", "Choose an item.", [{ field: "item_id", message: "No such item" }]);
      if (input.date > harareDate(ctx.clock())) throw problem("VALIDATION_ERROR", "That day has not come yet.", [{ field: "date", message: "Cannot be in the future" }]);
      if (input.kind !== "count" && input.quantity <= 0) throw problem("VALIDATION_ERROR", "More than 0.", [{ field: "quantity", message: "More than 0" }]);
      if (input.kind === "issue" && input.quantity > itemBalance(db, item.id).balance) {
        throw problem("VALIDATION_ERROR", "Not enough in stock.", [{ field: "quantity", message: `Only ${itemBalance(db, item.id).balance} ${item.unit} in stock` }]);
      }
      const row = {
        id: ctx.newId("km"), item_id: item.id, kind: input.kind, quantity: input.quantity, date: input.date, note: input.note?.trim() || null,
        meal_plan_id: null, recorded_by_name: user.person.name, recorded_at: ctx.clock().toISOString(),
      };
      db.kitchenMovements.push(row);
      return created(movementView(db, row));
    }),

    r.get("/kitchen/day", { permission: [...READERS] }, ({ ctx, url }) => {
      const date = url.searchParams.get("date") ?? harareDate(ctx.clock());
      if (!IsoDate.safeParse(date).success) throw problem("VALIDATION_ERROR", "Give the date.", [{ field: "date", message: "YYYY-MM-DD" }]);
      return ok(kitchenDay(ctx.db(), date));
    }),

    r.post("/kitchen/meal-plans", { permission: [...COOK] }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateKitchenMealPlanRequest, body);
      if (input.meal !== "other" && db.kitchenMealPlans.some((p) => p.date === input.date && p.meal === input.meal)) {
        throw problem("VALIDATION_ERROR", "That meal is planned.", [{ field: "meal", message: `${input.meal} on ${input.date} is already planned` }]);
      }
      input.ingredients.forEach((ing, i) => {
        if (!db.kitchenItems.some((k) => k.id === ing.item_id && k.active)) throw problem("VALIDATION_ERROR", "No such item.", [{ field: `ingredients[${i}].item_id`, message: "No such item" }]);
      });
      const plan: MockMealPlan = {
        id: ctx.newId("mp"), date: input.date, meal: input.meal, meal_label: input.meal_label?.trim() || null, visitors: input.visitors, contractors: input.contractors,
        planned_portions: input.planned_portions, menu: input.menu.trim(), cook_name: input.cook_name.trim(), ingredients: input.ingredients,
        issued_by_name: null, issued_at: null, received_by_name: null, received_at: null, receipt_note: null, actuals: null, planned_by_name: user.person.name, created_at: ctx.clock().toISOString(),
      };
      db.kitchenMealPlans.push(plan);
      return created(mealPlanView(db, plan));
    }),

    // ADD-71/72: the ingredients leave the stores as issue lines against this plan; a shortage stops it.
    r.post("/kitchen/meal-plans/:id/issue", { permission: [...STORES] }, ({ ctx, params, user }) => {
      const db = ctx.db();
      const plan = findPlan(db, params.id ?? "");
      if (plan.issued_at) throw problem("SEQUENCE_VIOLATION", "The ingredients were already issued.");
      const view = mealPlanView(db, plan);
      if (view.shortages.length > 0) throw problem("SEQUENCE_VIOLATION", `Not enough in stock: ${view.shortages.join("; ")}.`);
      const now = ctx.clock().toISOString();
      for (const ing of plan.ingredients) {
        db.kitchenMovements.push({ id: ctx.newId("km"), item_id: ing.item_id, kind: "issue", quantity: ing.quantity, date: plan.date, note: `For ${plan.meal} on ${plan.date}`, meal_plan_id: plan.id, recorded_by_name: user.person.name, recorded_at: now });
      }
      plan.issued_by_name = user.person.name;
      plan.issued_at = now;
      return ok(mealPlanView(db, plan));
    }),

    // additions.md §L: the stores issue, the kitchen confirms; both steps carry the name.
    r.post("/kitchen/meal-plans/:id/receive", { permission: [...COOK] }, ({ ctx, body, params, user }) => {
      const db = ctx.db();
      const plan = findPlan(db, params.id ?? "");
      const input = parseBody(ConfirmKitchenReceiptRequest, body ?? {});
      if (!plan.issued_at) throw problem("SEQUENCE_VIOLATION", "The stores have not issued the ingredients yet.");
      if (plan.received_at) throw problem("SEQUENCE_VIOLATION", `Already confirmed by ${plan.received_by_name ?? "someone"}.`);
      plan.received_by_name = user.person.name;
      plan.received_at = ctx.clock().toISOString();
      plan.receipt_note = input.note?.trim() || null;
      return ok(mealPlanView(db, plan));
    }),

    r.post("/kitchen/meal-plans/:id/actuals", { permission: [...COOK] }, ({ ctx, body, params, user }) => {
      const db = ctx.db();
      const plan = findPlan(db, params.id ?? "");
      const input = parseBody(RecordKitchenActualsRequest, body);
      if (!plan.issued_at) throw problem("SEQUENCE_VIOLATION", "Issue the ingredients before recording the meal.");
      if (!plan.received_at) throw problem("SEQUENCE_VIOLATION", "Confirm the ingredients reached the kitchen before recording the meal.");
      if (plan.actuals) throw problem("SEQUENCE_VIOLATION", "The meal is already recorded.");
      const issued = new Map(plan.ingredients.map((i) => [i.item_id, i.quantity]));
      (input.ingredients_used ?? []).forEach((u, i) => {
        const max = issued.get(u.item_id);
        if (max === undefined) throw problem("VALIDATION_ERROR", "Not in this meal.", [{ field: `ingredients_used[${i}].item_id`, message: "Not issued" }]);
        if (u.quantity > max + 1e-9) throw problem("VALIDATION_ERROR", "More than was issued.", [{ field: `ingredients_used[${i}].quantity`, message: `At most the ${max} issued` }]);
      });
      const reason = input.reason?.trim() || null;
      if (input.served !== plan.planned_portions && !reason) {
        throw problem("VALIDATION_ERROR", "Say why.", [{ field: "reason", message: `Served differs from the ${plan.planned_portions} planned: say why` }]);
      }
      plan.actuals = {
        served: input.served, leftover_portions: input.leftover_portions, waste_kg: input.waste_kg, reason, recorded_by_name: user.person.name, recorded_at: ctx.clock().toISOString(),
        ingredients_used: input.ingredients_used?.length ? input.ingredients_used : null,
      };
      return ok(mealPlanView(db, plan));
    }),
  ];
}
