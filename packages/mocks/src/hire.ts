// additions.md Phase 6: rented machines (ADD-78, CQ-76). Chargeable time follows the agreement, never
// all elapsed time; only verified entries count towards the cost incurred. Backend: app/modules/hire.
import type { HireAgreement, HireAgreementDetail, HireInvoice, HireOvertimeTerms, HirePayment, HireTimeEntry, HireTotals, Money } from "@mine360/schemas";
import { addMoney, subtractMoney, zeroMoney } from "@mine360/schemas";
import type { MockDb } from "./types";

export interface MockHireEntry extends Omit<HireTimeEntry, "chargeable" | "cost" | "basis" | "overtime_h"> {
  agreement_id: string;
  recorded_by_id: string;
}

export interface MockHireMoney extends HireInvoice {
  agreement_id: string;
  kind: "invoice" | "payment";
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => String(round2(n));

/** Rate × quantity in cents, half up (the backend uses Decimal the same way). */
function times(rate: Money, quantity: number, divisor = 1): Money {
  const cents = Math.round(Number(rate.amount) * 100);
  const total = Math.round(Number(((cents * quantity) / divisor).toFixed(6)));
  return { amount: (total / 100).toFixed(2), currency: rate.currency };
}

export interface MockOvertimeTerms extends HireOvertimeTerms {
  agreement_id: string;
}

const STEP = { none: 0, quarter_hour: 0.25, half_hour: 0.5, hour: 1 } as const;

/** The newest overtime terms in force on a day (additions.md §L). */
export function termsOn(terms: readonly MockOvertimeTerms[], day: string): MockOvertimeTerms | undefined {
  return terms
    .filter((t) => t.effective_from <= day)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from) || b.recorded_at.localeCompare(a.recorded_at))[0];
}

function roundUp(hours: number, rounding: MockOvertimeTerms["rounding"]): number {
  const step = STEP[rounding];
  if (step === 0 || hours <= 0) return round2(hours);
  return round2(Math.ceil(hours / step - 1e-9) * step);
}

/** Half-up cents (the backend's Decimal quantize). */
const cents = (n: number) => Math.round(Number((n * 100).toFixed(6))) / 100;

export function entryCharge(
  agreement: HireAgreement,
  e: Pick<HireTimeEntry, "working_h" | "standby_h" | "breakdown_h"> & { date: string },
  terms: readonly MockOvertimeTerms[] = [],
): Pick<HireTimeEntry, "chargeable" | "cost" | "basis" | "overtime_h"> {
  const basis = [`${fmt(e.working_h)} h working`];
  let standby = 0;
  if (agreement.standby_rule === "not_charged") basis.push(`${fmt(e.standby_h)} h standby, not charged`);
  else if (agreement.standby_rule === "full_rate") {
    standby = e.standby_h;
    basis.push(`${fmt(e.standby_h)} h standby at the full rate`);
  } else {
    standby = (e.standby_h * (agreement.standby_pct ?? 0)) / 100;
    basis.push(`${fmt(e.standby_h)} h standby at ${agreement.standby_pct ?? 0} % (${fmt(standby)} h)`);
  }
  const breakdown = agreement.breakdown_rule === "charged" ? e.breakdown_h : 0;
  basis.push(`${fmt(e.breakdown_h)} h breakdown, ${agreement.breakdown_rule === "charged" ? "charged" : "not charged"}`);
  let hours = round2(e.working_h + standby + breakdown);
  const rate = `${agreement.rate.currency} ${agreement.rate.amount}`;
  // additions.md §L (CQ-86): overtime under the structured terms in force that day.
  const t = termsOn(terms, e.date);
  const overtime = t ? roundUp(Math.max(0, (t.hours_basis === "working" ? e.working_h : hours) - t.included_hours_per_day), t.rounding) : null;
  if (agreement.rate_basis === "other") {
    basis.push(`Rate basis "other" (${agreement.rate_basis_note ?? "not described"}): the cost is not calculated`);
    return { chargeable: { quantity: hours, unit: "h" }, cost: null, basis, overtime_h: overtime };
  }
  let cost: Money;
  let chargeable: HireTimeEntry["chargeable"];
  let hourly: number;
  if (agreement.rate_basis === "hourly") {
    if (agreement.minimum_hours_per_day !== null && hours < agreement.minimum_hours_per_day) {
      basis.push(`Minimum ${fmt(agreement.minimum_hours_per_day)} h a day applies`);
      hours = agreement.minimum_hours_per_day;
    }
    const normal = overtime ? round2(hours - overtime) : hours;
    basis.push(`${fmt(normal)} h × ${rate} an hour`);
    chargeable = { quantity: hours, unit: "h" };
    cost = times(agreement.rate, normal);
    hourly = Number(agreement.rate.amount);
  } else {
    const days = hours > 0 ? 1 : 0;
    const weekly = agreement.rate_basis === "weekly";
    basis.push(days ? (weekly ? `1 chargeable day × ${rate} a week ÷ 7` : `1 chargeable day × ${rate} a day`) : "No chargeable time: no day charged");
    chargeable = { quantity: days, unit: "day" };
    cost = times(agreement.rate, days, weekly ? 7 : 1);
    hourly = t ? Number(agreement.rate.amount) / (weekly ? 7 : 1) / t.included_hours_per_day : Number(agreement.rate.amount);
  }
  if (t && overtime) {
    const on = t.hours_basis === "working" ? "working" : "chargeable";
    const otRate = t.overtime_rate ? Number(t.overtime_rate.amount) : cents(hourly * (t.multiplier ?? 1));
    const how = t.overtime_rate ? `${agreement.rate.currency} ${t.overtime_rate.amount} an hour` : `${fmt(t.multiplier ?? 1)} × the hourly rate (${agreement.rate.currency} ${otRate.toFixed(2)})`;
    basis.push(`Overtime: ${fmt(overtime)} h of ${on} time beyond ${fmt(t.included_hours_per_day)} h at ${how} (terms from ${t.effective_from})`);
    cost = addMoney(cost, times({ amount: otRate.toFixed(2), currency: agreement.rate.currency }, overtime));
  } else if (t) {
    basis.push(`No overtime: within ${fmt(t.included_hours_per_day)} h`);
  }
  return { chargeable, cost, basis, overtime_h: overtime };
}

export function entryView(db: MockDb, agreement: HireAgreement, e: MockHireEntry): HireTimeEntry {
  const { agreement_id: _a, recorded_by_id: _r, ...rest } = e;
  return { ...rest, ...entryCharge(agreement, e, termsOf(db, agreement.id)) };
}

export const termsOf = (db: MockDb, agreementId: string) => db.hireOvertimeTerms.filter((t) => t.agreement_id === agreementId);

function moneyView(m: MockHireMoney): HireInvoice | HirePayment {
  const { agreement_id: _a, kind: _k, ...rest } = m;
  return rest;
}

export function hireTotals(db: MockDb, agreement: HireAgreement): HireTotals {
  const entries = db.hireEntries.filter((e) => e.agreement_id === agreement.id).map((e) => entryView(db, agreement, e));
  const verified = entries.filter((e) => e.verified_at);
  const zero = zeroMoney(agreement.rate.currency);
  const sum = (kind: MockHireMoney["kind"]) =>
    db.hireMoney.filter((m) => m.agreement_id === agreement.id && m.kind === kind).reduce((s, m) => addMoney(s, m.amount), zero);
  const invoiced = sum("invoice");
  const paid = sum("payment");
  return {
    overtime_h: termsOf(db, agreement.id).length > 0 ? round2(verified.reduce((s, e) => s + (e.overtime_h ?? 0), 0)) : null,
    productive_h: round2(verified.reduce((s, e) => s + e.working_h, 0)),
    chargeable: { quantity: round2(verified.reduce((s, e) => s + e.chargeable.quantity, 0)), unit: agreement.rate_basis === "daily" || agreement.rate_basis === "weekly" ? "day" : "h" },
    cost_incurred: agreement.rate_basis === "other" ? null : verified.reduce((s, e) => addMoney(s, e.cost ?? zero), zero),
    unverified_entries: entries.length - verified.length,
    invoiced,
    paid,
    balance: subtractMoney(invoiced, paid),
  };
}

export function hireDetail(db: MockDb, agreement: HireAgreement): HireAgreementDetail {
  const mine = (kind: MockHireMoney["kind"]) =>
    db.hireMoney
      .filter((m) => m.agreement_id === agreement.id && m.kind === kind)
      .sort((a, b) => a.date.localeCompare(b.date) || a.recorded_at.localeCompare(b.recorded_at))
      .map(moneyView);
  return {
    overtime_terms: termsOf(db, agreement.id)
      .sort((a, b) => a.effective_from.localeCompare(b.effective_from) || a.recorded_at.localeCompare(b.recorded_at))
      .map(({ agreement_id: _a, ...t }) => t),
    agreement,
    entries: db.hireEntries
      .filter((e) => e.agreement_id === agreement.id)
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((e) => entryView(db, agreement, e)),
    invoices: mine("invoice"),
    payments: mine("payment"),
    totals: hireTotals(db, agreement),
  };
}
