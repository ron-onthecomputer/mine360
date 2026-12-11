// ADD-38 weekly budget plans and ADD-39 cash against the budget (backend: app/modules/budget).
import {
  addMoney,
  compareMoney,
  money,
  subtractMoney,
  zeroMoney,
  type BudgetCategory,
  type BudgetPlan,
  type CashBudgetCheck,
  type CashCharge,
  type CashLine,
  type CashRequest,
  type Money,
} from "@mine360/schemas";
import { assessApproval } from "./approvals";
import { harareDate, periodLabel } from "./clock";
import { approvedSalaries } from "./payroll";

export { periodLabel };
import { recomputeCash } from "./helpers";
import type { MockBudgetPlan, MockContext, MockDb } from "./types";

const CATEGORY: Record<BudgetCategory, string> = { fuel: "Fuel", food: "Food", parts: "Parts", ppe: "PPE", transport: "Transport", other: "Other", salaries: "Salaries" };
export const categoryLabel = (category: BudgetCategory) => CATEGORY[category];

/** The last approved amount (an approval may lower the requested amount). */
export function approvedAmount(request: CashRequest): Money {
  // additions.md §L: an approved change after release adds its extra to the request's approval.
  const extras = (request.amendments ?? []).filter((a) => a.status === "approved" || a.status === "released").reduce((sum, a) => addMoney(sum, a.extra), zeroMoney(request.amount.currency));
  const approved = [...request.events].reverse().find((e) => e.kind === "approved")?.amount ?? subtractMoney(request.amount, extras);
  return addMoney(approved, extras);
}

/** States in which an approval stands, so the cash counts against its budget line. */
const COUNTED: readonly CashRequest["state"][] = ["approved", "released", "partially_accounted", "accounted", "closed"];

/** Approved cash counted against a budget line. */
export function spentOnLine(db: MockDb, lineId: string, currency: Money["currency"]): Money {
  // additions.md §L: the salaries line is spent by approved pay runs ending within the plan's period.
  const plan = db.budgetPlans.find((p) => p.lines.some((l) => l.id === lineId));
  const line = plan?.lines.find((l) => l.id === lineId);
  if (plan && line?.category === "salaries") return money(approvedSalaries(db, plan.starts_on, plan.ends_on, currency).toFixed(2), currency);
  return db.cashRequests
    .filter((c) => c.budget_check?.line_id === lineId && COUNTED.includes(c.state))
    .reduce((sum, c) => addMoney(sum, approvedAmount(c)), zeroMoney(currency));
}

export function budgetPlanView(db: MockDb, plan: MockBudgetPlan): BudgetPlan {
  const { created_by_id: _creator, ...rest } = plan;
  return {
    ...rest,
    lines: plan.lines.map(({ proposed_by_id: _proposer, ...line }) => {
      const spent = spentOnLine(db, line.id, plan.currency);
      return { ...line, spent, remaining: line.state === "approved" ? subtractMoney(line.amount, spent) : null };
    }),
  };
}

/** The plan covering a date in a currency (plans of one currency never overlap). */
export function planOn(db: MockDb, date: string, currency: Money["currency"]): MockBudgetPlan | undefined {
  return db.budgetPlans.find((p) => p.currency === currency && p.starts_on <= date && date <= p.ends_on);
}

/** ADD-39: is this amount within what remains of the approved line for the category on that date? */
export function checkBudget(db: MockDb, category: BudgetCategory, amount: Money, date: string): CashBudgetCheck {
  const plan = planOn(db, date, amount.currency);
  const line = plan?.lines.find((l) => l.category === category && l.state === "approved");
  if (!plan || !line) {
    return {
      category, plan_id: plan?.id ?? null, line_id: null, starts_on: plan?.starts_on ?? null, ends_on: plan?.ends_on ?? null,
      budget: null, spent: zeroMoney(amount.currency), remaining: null, within: false, overrun: amount,
    };
  }
  const spent = spentOnLine(db, line.id, amount.currency);
  const remaining = subtractMoney(line.amount, spent);
  const within = compareMoney(amount, remaining) <= 0;
  const over = subtractMoney(amount, compareMoney(remaining, zeroMoney(amount.currency)) > 0 ? remaining : zeroMoney(amount.currency));
  return {
    category, plan_id: plan.id, line_id: line.id, starts_on: plan.starts_on, ends_on: plan.ends_on,
    budget: line.amount, spent, remaining, within, overrun: within ? null : over,
  };
}

export interface NewCash {
  section_id: string;
  purpose: string;
  amount: Money;
  category: BudgetCategory;
  requested_by: { id: string; name: string };
  requested_at: string;
  /** ADD-62: the supplier, items and known charges (CQ-72). */
  supplier?: string;
  lines?: CashLine[];
  charges?: CashCharge[];
}

/**
 * Creates a cash request with its budget check (ADD-39). Within the remaining approved budget it
 * is approved at once by the System, as its own event (INV-17, INV-02); otherwise it waits for the
 * Boss, who is told.
 */
export function openCashRequest(ctx: MockContext, input: NewCash): CashRequest {
  const db = ctx.db();
  const now = ctx.clock().toISOString();
  const check = checkBudget(db, input.category, input.amount, harareDate(ctx.clock()));
  const zero = zeroMoney(input.amount.currency);
  const request: CashRequest = {
    id: ctx.newId("cr"),
    section_id: input.section_id,
    requested_by_name: input.requested_by.name,
    purpose: input.purpose.trim(),
    amount: input.amount,
    state: check.within ? "approved" : "requested",
    released: zero,
    verified: zero,
    returned: zero,
    unexplained: zero,
    events: [{ id: ctx.newId("ce"), kind: "requested", amount: input.amount, actor_name: input.requested_by.name, occurred_at: input.requested_at, note: null }],
    receipts: [],
    category: input.category,
    budget_check: check,
    supplier: input.supplier?.trim() || null,
    lines: input.lines ?? null,
    charges: input.charges ?? null,
    version: 1,
    approval: null,
  };
  // The request joins the list first, so the 48-hour rule can see its neighbours (ADD-62).
  db.cashRequests.push(request);
  db.cashRequesters[request.id] = input.requested_by.id;
  request.approval = assessApproval(db, request);
  const approval = request.approval;
  if (check.within && check.starts_on && check.ends_on) {
    request.events.push({
      id: ctx.newId("ce"), kind: "approved", amount: input.amount, actor_name: "System", occurred_at: now,
      note: `Within budget (${categoryLabel(input.category)}, ${periodLabel(check.starts_on, check.ends_on)})`,
    });
  } else {
    const why = check.budget
      ? `${categoryLabel(input.category)} is over budget by ${check.overrun?.amount ?? input.amount.amount} ${input.amount.currency}.`
      : `No approved ${categoryLabel(input.category)} budget for this week.`;
    const who = approval.required === 2 ? " Needs two different executives." : "";
    db.notifications.unshift({
      id: ctx.newId("ntf"), kind: "cash_approval_needed", severity: "info", created_at: now, acked_at: null,
      title: `Cash to approve: ${input.amount.amount} ${input.amount.currency}`,
      body: `${input.requested_by.name}: ${request.purpose}. ${why}${who}`, link: `/cash?request=${request.id}`,
    });
  }
  const index = db.cashRequests.findIndex((c) => c.id === request.id);
  db.cashRequests[index] = recomputeCash(request);
  return db.cashRequests[index];
}
