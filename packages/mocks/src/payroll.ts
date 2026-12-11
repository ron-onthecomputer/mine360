// additions.md Phase 8: pay terms (ADD-73), pay runs and "My pay" (ADD-74), CQ-78.
// Backend: app/modules/payroll. Days present are counted once per date; hours run from clock-in to
// clock-out; an employee without pay terms gets no amount ("Pay terms not set"), never 0.
import type { Money, PayAdjustment, PayLine, PayPayment, PayRun, PayRunEvent, PayTerms, PayTotal } from "@mine360/schemas";
import { APPROVAL_LIMIT_USD, inUsd } from "./approvals";
import { planOn } from "./budget";
import { addDays, harareDate, hoursBetween } from "./clock";
import type { MockDb } from "./types";

export interface MockPaySnapshot {
  employee: { id: string; name: string };
  basis: PayTerms["basis"] | null;
  days_present: number;
  hours_clocked: number;
  output: number | null;
  base: Money | null;
  breakdown: string[];
  missing: string | null;
}

export interface MockPayRun {
  id: string;
  period_from: string;
  period_to: string;
  version: number;
  snapshot: MockPaySnapshot[];
  prepared_by_id: string;
  prepared_by_name: string;
  prepared_at: string;
  approved_by_name: string | null;
  approved_at: string | null;
  history: PayRunEvent[];
  /** additions.md §L: approvals given to each version; above the limit two different executives. */
  approvals: { by_id: string; by_name: string; at: string; version: number }[];
}

export interface MockPayAdjustment extends PayAdjustment {
  run_id: string;
  employee_id: string;
}

export interface MockPayPayment extends PayPayment {
  run_id: string;
  employee_id: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => String(round2(n));
const money = (n: number, currency: Money["currency"]): Money => ({ amount: (Math.round(n * 100) / 100).toFixed(2), currency });
const daysInMonth = (date: string) => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();

export function periodDays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

function termsOn(terms: PayTerms[], day: string): PayTerms | undefined {
  return terms.find((t) => t.effective_from <= day && (t.effective_to === null || day <= t.effective_to));
}

const PER = { hourly: "an hour", daily: "a day", monthly: "a month", output: "" } as const;

/** ADD-74: one employee's base pay for a period, from their terms and the approved records. */
export function snapshotFor(db: MockDb, employee: { id: string; name: string }, from: string, to: string): MockPaySnapshot {
  const days = periodDays(from, to);
  const shiftDates = new Map(db.shifts.map((s) => [s.id, s.date]));
  // Each date once, however many shifts or tasks overlap (ADD-74).
  const present = new Set(
    db.attendance
      .filter((a) => a.employee_id === employee.id && (a.status === "present" || a.status === "late"))
      .map((a) => shiftDates.get(a.shift_id) ?? "")
      .filter((d) => d >= from && d <= to),
  );
  const hoursByDay = new Map<string, number>();
  const clocks = db.clockEvents.filter((c) => c.employee_id === employee.id).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  clocks.forEach((c, i) => {
    const next = clocks[i + 1];
    if (c.kind !== "in" || next?.kind !== "out") return;
    const day = harareDate(new Date(c.occurred_at));
    if (day >= from && day <= to) hoursByDay.set(day, (hoursByDay.get(day) ?? 0) + hoursBetween(c.occurred_at, next.occurred_at));
  });
  const outputByDay = new Map<string, number>();
  for (const d of db.deployments) {
    const day = shiftDates.get(d.shift_id) ?? "";
    const m = db.measurements[d.id];
    if (d.operator.id !== employee.id || day < from || day > to || m?.status !== "measured" || m.unit !== "t" || m.quantity == null) continue;
    outputByDay.set(day, (outputByDay.get(day) ?? 0) + m.quantity);
  }
  const hoursTotal = round2([...hoursByDay.values()].reduce((s, h) => s + h, 0));
  const terms = db.payTerms.filter((t) => t.employee.id === employee.id).sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  const used = new Map<string, { terms: PayTerms; days: number; present: number; hours: number; output: number }>();
  let uncovered = 0;
  for (const day of days) {
    const t = termsOn(terms, day);
    if (!t) {
      uncovered += 1;
      continue;
    }
    const u = used.get(t.id) ?? { terms: t, days: 0, present: 0, hours: 0, output: 0 };
    u.days += 1;
    if (present.has(day)) u.present += 1;
    u.hours += hoursByDay.get(day) ?? 0;
    u.output += outputByDay.get(day) ?? 0;
    used.set(t.id, u);
  }
  const groups = [...used.values()];
  const last = groups.at(-1)?.terms;
  const outputTotal = last?.basis === "output" ? round2([...outputByDay.values()].reduce((s, q) => s + q, 0)) : null;
  const base = { employee, days_present: present.size, hours_clocked: hoursTotal, output: outputTotal };
  if (groups.length === 0) return { ...base, basis: null, base: null, breakdown: [], missing: "Pay terms not set" };
  const currency = groups[0]?.terms.rate.currency ?? "USD";
  if (groups.some((g) => g.terms.rate.currency !== currency)) return { ...base, basis: last?.basis ?? null, base: null, breakdown: [], missing: "Pay terms change currency in the period" };
  let total = 0;
  const breakdown: string[] = [];
  for (const g of groups) {
    const rate = Number(g.terms.rate.amount);
    const r = `${currency} ${g.terms.rate.amount}`;
    if (g.terms.basis === "hourly") {
      total += rate * g.hours;
      breakdown.push(`${fmt(g.hours)} h clocked × ${r} ${PER.hourly}`);
    } else if (g.terms.basis === "daily") {
      total += rate * g.present;
      breakdown.push(`${g.present} day(s) present × ${r} ${PER.daily}`);
    } else if (g.terms.basis === "monthly") {
      for (const day of days) if (termsOn(terms, day)?.id === g.terms.id) total += rate / daysInMonth(day);
      breakdown.push(`${r} ${PER.monthly}, pro rata for ${g.days} day(s)`);
    } else {
      total += rate * g.output;
      const unit = g.terms.output_unit ?? "unit";
      breakdown.push(`${fmt(g.output)} ${unit} measured × ${r} a ${unit}`);
    }
  }
  if (uncovered > 0) breakdown.push(`No pay terms for ${uncovered} day(s) of the period`);
  return { ...base, basis: last?.basis ?? null, base: money(total, currency), breakdown, missing: null };
}

export function snapshotRun(db: MockDb, from: string, to: string): MockPaySnapshot[] {
  return db.people
    .filter((p) => p.role === "employee" && !p.deleted)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => snapshotFor(db, { id: p.id, name: p.name }, from, to));
}

const SIGN: Record<PayAdjustment["kind"], 1 | -1> = { overtime: 1, allowance: 1, advance: -1, deduction: -1 };

export function lineView(db: MockDb, run: MockPayRun, s: MockPaySnapshot): PayLine {
  const adjustments = db.payAdjustments.filter((a) => a.run_id === run.id && a.employee_id === s.employee.id);
  const payments = db.payPayments.filter((p) => p.run_id === run.id && p.employee_id === s.employee.id);
  const strip = <T extends { run_id: string; employee_id: string }>({ run_id: _r, employee_id: _e, ...rest }: T) => rest;
  const currency = s.base?.currency ?? "USD";
  const due = s.base === null ? null : round2(Number(s.base.amount) + adjustments.reduce((sum, a) => sum + SIGN[a.kind] * Number(a.amount.amount), 0));
  const paid = s.base === null ? null : round2(payments.reduce((sum, p) => sum + Number(p.amount.amount), 0));
  return {
    employee: s.employee,
    basis: s.basis,
    days_present: s.days_present,
    hours_clocked: s.hours_clocked,
    output: s.output,
    base: s.base,
    adjustments: adjustments.map(strip),
    amount_due: due === null ? null : money(due, currency),
    paid: paid === null ? null : money(paid, currency),
    balance: due === null || paid === null ? null : money(due - paid, currency),
    payments: payments.map(strip),
    breakdown: s.breakdown,
    missing: s.missing,
  };
}

/** The approvals of the run's current version. */
export const currentApprovals = (run: MockPayRun) => run.approvals.filter((a) => a.version === run.version);

function dueByCurrency(db: MockDb, run: MockPayRun): Map<Money["currency"], number> {
  const due = new Map<Money["currency"], number>();
  for (const s of run.snapshot) {
    const l = lineView(db, run, s);
    if (l.amount_due) due.set(l.amount_due.currency, round2((due.get(l.amount_due.currency) ?? 0) + Number(l.amount_due.amount)));
  }
  return due;
}

/** additions.md §L: pay due on approved runs ending in [from, to], in one currency (what the salaries line paid for). */
export function approvedSalaries(db: MockDb, from: string, to: string, currency: Money["currency"], exclude?: string): number {
  return round2(
    db.payRuns.filter((r) => r.approved_at && r.id !== exclude && r.period_to >= from && r.period_to <= to).reduce((sum, r) => sum + (dueByCurrency(db, r).get(currency) ?? 0), 0),
  );
}

/**
 * additions.md §L: the run's total in USD decides one or two executives (the cash limit); a ZWG total
 * without a rate needs two. It is paid from the salaries line of the approved budget for the week it ends in.
 */
export function assessRun(db: MockDb, run: MockPayRun): Pick<PayRun, "approvals_required" | "limit_usd" | "total_usd" | "budget_check"> {
  const due = dueByCurrency(db, run);
  let total: number | null = 0;
  for (const [currency, amount] of due) {
    const usd = inUsd(db, money(amount, currency), run.period_to).usd;
    total = total === null || usd === null ? null : round2(total + Number(usd.amount));
  }
  const required = total === null || total > Number(APPROVAL_LIMIT_USD.amount) ? 2 : 1;
  const usdDue = due.get("USD") ?? 0;
  const plan = planOn(db, run.period_to, "USD");
  const line = plan?.lines.find((l) => l.category === "salaries" && l.state === "approved");
  const value = money(usdDue, "USD");
  let check: PayRun["budget_check"];
  if (!plan || !line) {
    check = { category: "salaries", plan_id: plan?.id ?? null, line_id: null, starts_on: plan?.starts_on ?? null, ends_on: plan?.ends_on ?? null, budget: null, spent: money(0, "USD"), remaining: null, within: false, overrun: value };
  } else {
    const spent = approvedSalaries(db, plan.starts_on, plan.ends_on, "USD", run.id);
    const remaining = round2(Number(line.amount.amount) - spent);
    const within = usdDue <= remaining;
    check = {
      category: "salaries", plan_id: plan.id, line_id: line.id, starts_on: plan.starts_on, ends_on: plan.ends_on, budget: line.amount,
      spent: money(spent, "USD"), remaining: money(remaining, "USD"), within, overrun: within ? null : money(usdDue - Math.max(remaining, 0), "USD"),
    };
  }
  return { approvals_required: required, limit_usd: APPROVAL_LIMIT_USD, total_usd: total === null ? null : money(total, "USD"), budget_check: check };
}

export function payRunView(db: MockDb, run: MockPayRun): PayRun {
  const lines = run.snapshot.map((s) => lineView(db, run, s));
  const totals = new Map<Money["currency"], { due: number; paid: number }>();
  for (const l of lines) {
    if (!l.amount_due || !l.paid) continue;
    const t = totals.get(l.amount_due.currency) ?? { due: 0, paid: 0 };
    t.due += Number(l.amount_due.amount);
    t.paid += Number(l.paid.amount);
    totals.set(l.amount_due.currency, t);
  }
  const totalList: PayTotal[] = [...totals.entries()].map(([currency, t]) => ({ currency, due: money(t.due, currency), paid: money(t.paid, currency), outstanding: money(t.due - t.paid, currency) }));
  const owing = lines.filter((l) => l.balance && Number(l.balance.amount) > 0);
  const anyDue = lines.some((l) => l.amount_due && Number(l.amount_due.amount) > 0);
  return {
    id: run.id,
    period_from: run.period_from,
    period_to: run.period_to,
    status: run.approved_at === null ? "prepared" : anyDue && owing.length === 0 ? "paid" : "approved",
    version: run.version,
    lines,
    totals: totalList,
    employees_without_terms: lines.filter((l) => l.missing === "Pay terms not set").length,
    prepared_by_name: run.prepared_by_name,
    prepared_at: run.prepared_at,
    approved_by_name: run.approved_by_name,
    approved_at: run.approved_at,
    history: run.history,
    approvals: currentApprovals(run).map(({ by_name, at }) => ({ by_name, at })),
    ...assessRun(db, run),
  };
}
