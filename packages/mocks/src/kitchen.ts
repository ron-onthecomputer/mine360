// additions.md Phase 7: the kitchen plan (ADD-71) and kitchen stores (ADD-72), CQ-77.
// Backend: app/modules/kitchen. Stock comes from the ledger; a missing price is "not configured",
// never 0; each person is counted once however many tasks they have.
import type { KitchenDay, KitchenItem, KitchenMealPlan, KitchenMovement, Money } from "@mine360/schemas";
import { addMoney } from "@mine360/schemas";
import type { MockDb } from "./types";

/** Leftovers above this share of the planned portions are flagged as unusual waste (our setting, §F). */
export const UNUSUAL_LEFTOVER_PCT = 15;

export interface MockKitchenItem extends Omit<KitchenItem, "balance" | "last_movement_at"> {
  active: boolean;
}

export interface MockKitchenMovement extends Omit<KitchenMovement, "item"> {
  item_id: string;
}

export interface MockMealPlan
  extends Omit<KitchenMealPlan, "headcount" | "ingredients" | "estimated_cost" | "unpriced" | "shortages" | "status" | "unusual_waste"> {
  visitors: number;
  contractors: number;
  ingredients: { item_id: string; quantity: number }[];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Ledger order: by date, then when recorded. A count sets the balance; receipts add; issues take away. */
export function itemBalance(db: MockDb, itemId: string): { balance: number; last: string | null } {
  const lines = db.kitchenMovements.filter((m) => m.item_id === itemId).sort((a, b) => a.date.localeCompare(b.date) || a.recorded_at.localeCompare(b.recorded_at));
  let balance = 0;
  for (const m of lines) balance = m.kind === "count" ? m.quantity : m.kind === "receipt" ? balance + m.quantity : balance - m.quantity;
  return { balance: round3(balance), last: lines.at(-1)?.recorded_at ?? null };
}

export function itemView(db: MockDb, item: MockKitchenItem): KitchenItem {
  const { active: _a, ...rest } = item;
  const { balance, last } = itemBalance(db, item.id);
  return { ...rest, balance, last_movement_at: last };
}

export function movementView(db: MockDb, m: MockKitchenMovement): KitchenMovement {
  const { item_id, ...rest } = m;
  const item = db.kitchenItems.find((i) => i.id === item_id);
  return { ...rest, item: { id: item_id, name: item?.name ?? item_id, unit: item?.unit ?? "" } };
}

function times(price: Money, quantity: number): Money {
  const cents = Math.round(Number(price.amount) * 100);
  return { amount: (Math.round(Number((cents * quantity).toFixed(6))) / 100).toFixed(2), currency: price.currency };
}

/** ADD-71: the crew expected on a date, each person once: attendance, then the day's work schedule. */
export function crewExpected(db: MockDb, date: string): { count: number; basis: string[] } {
  const shifts = new Set(db.shifts.filter((s) => s.date === date).map((s) => s.id));
  const marked = new Set(db.attendance.filter((a) => shifts.has(a.shift_id) && (a.status === "present" || a.status === "late")).map((a) => a.employee_id));
  const away = new Set(db.attendance.filter((a) => shifts.has(a.shift_id) && (a.status === "absent" || a.status === "leave")).map((a) => a.employee_id));
  const scheduled = new Set<string>([
    ...db.deployments.filter((d) => shifts.has(d.shift_id) && d.status !== "cancelled").map((d) => d.operator.id),
    ...db.crewAssignments.filter((a) => shifts.has(a.shift_id)).map((a) => a.employee_id),
    ...db.crewTasks.filter((t) => shifts.has(t.shift_id) && t.employee).map((t) => t.employee?.id ?? ""),
  ]);
  const extra = [...scheduled].filter((id) => id && !marked.has(id) && !away.has(id));
  if (shifts.size === 0) return { count: 0, basis: ["No shift planned for this day"] };
  return {
    count: marked.size + extra.length,
    basis: [`${marked.size} marked present or late`, `${extra.length} more on the day's work schedule (releases, crew list, tasks), not yet marked`, "Each person is counted once"],
  };
}

export function mealPlanView(db: MockDb, plan: MockMealPlan): KitchenMealPlan {
  const crew = crewExpected(db, plan.date);
  const issued = plan.issued_at !== null;
  const unpriced: string[] = [];
  const shortages: string[] = [];
  let cost: Money | null = null;
  const ingredients = plan.ingredients.map((ing) => {
    const item = db.kitchenItems.find((i) => i.id === ing.item_id);
    const available = itemBalance(db, ing.item_id).balance;
    const short = issued ? 0 : Math.max(0, round3(ing.quantity - available));
    const line = item?.unit_price ? times(item.unit_price, ing.quantity) : null;
    const current: Money | null = cost;
    if (!line) unpriced.push(item?.name ?? ing.item_id);
    else if (current && current.currency !== line.currency) unpriced.push(`${item?.name ?? ing.item_id} (priced in ${line.currency})`);
    else cost = current ? addMoney(current, line) : line;
    if (short > 0) shortages.push(`${item?.name ?? ing.item_id}: ${short} ${item?.unit ?? ""} short`.trim());
    return { item: { id: ing.item_id, name: item?.name ?? ing.item_id, unit: item?.unit ?? "" }, quantity: ing.quantity, available, short, cost: line };
  });
  const { visitors, contractors, ingredients: _i, ...rest } = plan;
  return {
    ...rest,
    headcount: { crew: crew.count, visitors, contractors, total: crew.count + visitors + contractors, basis: crew.basis },
    ingredients,
    estimated_cost: cost,
    unpriced,
    shortages,
    status: plan.actuals ? "served" : plan.received_at ? "received" : issued ? "issued" : "planned",
    unusual_waste: plan.actuals !== null && plan.planned_portions > 0 && (plan.actuals.leftover_portions / plan.planned_portions) * 100 > UNUSUAL_LEFTOVER_PCT,
  };
}

export function kitchenDay(db: MockDb, date: string): KitchenDay {
  const crew = crewExpected(db, date);
  const order = ["breakfast", "lunch", "supper", "other"];
  return {
    date,
    crew_expected: crew.count,
    crew_basis: crew.basis,
    plans: db.kitchenMealPlans
      .filter((p) => p.date === date)
      .sort((a, b) => order.indexOf(a.meal) - order.indexOf(b.meal) || a.created_at.localeCompare(b.created_at))
      .map((p) => mealPlanView(db, p)),
  };
}

