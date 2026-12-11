// additions.md Phase 10 (CQ-80): the Executive summary's loss, hire, kitchen and payroll sections
// (ADD-83 steps 4 and 5). Backend: app/modules/executive/extras.py. USD only; other currencies are
// counted and left out, never converted here.
import type { ExecutiveHire, ExecutiveKitchen, ExecutiveLosses, ExecutivePayroll, Money } from "@mine360/schemas";
import { addMoney, subtractMoney, zeroMoney } from "@mine360/schemas";
import { harareDayBounds } from "./clock";
import { hireDetail } from "./hire";
import { mealPlanView } from "./kitchen";
import { downtimeEstimate } from "./downtime";
import { currentApprovals, payRunView } from "./payroll";
import type { MockDb } from "./types";

const round2 = (n: number) => Math.round(n * 100) / 100;
const USD = zeroMoney("USD");
const sum = (values: Money[]) => values.reduce((s, m) => addMoney(s, m), USD);
const minutes = (from: string, to: string) => Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 60_000));

export function lossesIn(db: MockDb, from: string, to: string, now: Date): ExecutiveLosses {
  const start = harareDayBounds(from).from;
  const end = harareDayBounds(to).from;
  const problems = db.problemReports.filter((p) => p.occurred_at >= start && p.occurred_at < end);
  const open = problems.filter((p) => p.status === "open");
  // additions.md §L: downtime estimates (hire cost and tonnes, apart) for every resolved stoppage.
  const estimates = new Map(problems.map((p) => [p.id, downtimeEstimate(db, p, now)]));
  const known = [...estimates.values()].filter((e): e is NonNullable<typeof e> => e !== null);
  const tonnes = known.map((e) => e.tonnes_lost).filter((t): t is number => t !== null);
  const items = [...problems]
    .sort((a, b) => (a.status === b.status ? b.occurred_at.localeCompare(a.occurred_at) : a.status === "open" ? -1 : 1))
    .slice(0, 10)
    .map((p) => ({
      id: p.id,
      kind: p.kind,
      description: p.description,
      equipment_code: p.equipment_id ? (db.equipment.find((e) => e.id === p.equipment_id)?.code ?? null) : null,
      section_name: p.section_id ? (db.sections.find((s) => s.id === p.section_id)?.name ?? null) : null,
      status: p.status,
      cause: p.loss?.cause ?? null,
      owner_name: p.loss?.owner.name ?? null,
      corrective_action: p.loss?.corrective_action ?? null,
      expected_resolution_at: p.loss?.expected_resolution_at ?? null,
      duration_min: p.resolved_at ? minutes(p.occurred_at, p.resolved_at) : null,
      downtime: estimates.get(p.id) ?? null,
    }));
  return {
    downtime_min: problems.reduce((s, p) => s + (p.resolved_at ? minutes(p.occurred_at, p.resolved_at) : 0), 0),
    open: open.length,
    open_without_owner: open.filter((p) => !p.loss).length,
    items,
    hire_cost_while_down: sum(known.flatMap((e) => (e.hire_cost && e.hire_cost.currency === "USD" ? [e.hire_cost] : []))),
    tonnes_lost: tonnes.length > 0 ? Math.round(tonnes.reduce((s, t) => s + t, 0) * 10) / 10 : null,
  };
}

export function hireIn(db: MockDb, from: string, to: string): ExecutiveHire {
  const usd = db.hireAgreements.filter((a) => a.rate.currency === "USD");
  const details = usd.map((a) => hireDetail(db, a));
  const entries = details.flatMap((d) => d.entries).filter((e) => e.date >= from && e.date < to);
  const verified = entries.filter((e) => e.verified_at);
  const money = (kind: "invoices" | "payments", inPeriod: boolean) =>
    sum(details.flatMap((d) => d[kind]).filter((m) => !inPeriod || (m.date >= from && m.date < to)).map((m) => m.amount));
  return {
    agreements: db.hireAgreements.filter((a) => a.status === "active").length,
    productive_h: round2(verified.reduce((s, e) => s + e.working_h, 0)),
    chargeable_h: round2(verified.filter((e) => e.chargeable.unit === "h").reduce((s, e) => s + e.chargeable.quantity, 0)),
    chargeable_days: round2(verified.filter((e) => e.chargeable.unit === "day").reduce((s, e) => s + e.chargeable.quantity, 0)),
    cost_incurred: sum(verified.flatMap((e) => (e.cost ? [e.cost] : []))),
    invoiced: money("invoices", true),
    paid: money("payments", true),
    balance: subtractMoney(money("invoices", false), money("payments", false)),
    unverified_days: entries.length - verified.length,
    other_currency: db.hireAgreements.length - usd.length,
  };
}

export function kitchenIn(db: MockDb, from: string, to: string): ExecutiveKitchen {
  const plans = db.kitchenMealPlans.filter((p) => p.date >= from && p.date < to).map((p) => mealPlanView(db, p));
  const priced = plans.flatMap((p) => (p.estimated_cost && p.estimated_cost.currency === "USD" ? [p.estimated_cost] : []));
  return {
    meals_planned: plans.length,
    meals_served: plans.filter((p) => p.status === "served").length,
    portions_planned: plans.reduce((s, p) => s + p.planned_portions, 0),
    served: plans.reduce((s, p) => s + (p.actuals?.served ?? 0), 0),
    estimated_cost: priced.length > 0 ? sum(priced) : null,
    unpriced_items: [...new Set(plans.flatMap((p) => p.unpriced))].sort(),
    meals_short: plans.filter((p) => p.shortages.length > 0).length,
    unusual_waste_meals: plans.filter((p) => p.unusual_waste).length,
  };
}

export function payrollIn(db: MockDb, from: string, to: string, viewerId?: string): ExecutivePayroll {
  const runs = db.payRuns.filter((r) => r.period_to >= from && r.period_to < to).map((r) => payRunView(db, r));
  const totals = runs.flatMap((r) => r.totals).filter((t) => t.currency === "USD");
  const latest = [...db.payRuns].sort((a, b) => b.period_to.localeCompare(a.period_to))[0];
  return {
    runs_waiting: payRunsWaitingFor(db, viewerId ?? ""),
    due: sum(totals.map((t) => t.due)),
    paid: sum(totals.map((t) => t.paid)),
    outstanding: sum(totals.map((t) => t.outstanding)),
    employees_without_terms: latest ? payRunView(db, latest).employees_without_terms : 0,
  };
}

/** Pay runs this executive can approve now: not their own preparation, not already approved by them. */
export function payRunsWaitingFor(db: MockDb, viewerId: string): number {
  return db.payRuns.filter((r) => !r.approved_at && r.prepared_by_id !== viewerId && !currentApprovals(r).some((a) => a.by_id === viewerId)).length;
}
