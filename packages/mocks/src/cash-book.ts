// additions.md §L (CQ-83): the site cash book. Backend: app/modules/cashbook/service.py.
// Lines come from their own records, so nothing is counted twice: the opening balance and head-office
// transfers (stored here), cash released to people and balances handed back (cash releases only, not
// direct purchases), salaries the cashier paid from site cash and supplier refunds handed to the cashier.
// Before an opening balance the balance is "Not configured" (null), never 0.
import type { CashBook, CashBookBalance, CashBookLine, Money } from "@mine360/schemas";
import { harareDayBounds } from "./clock";
import type { MockDb } from "./types";

export interface MockCashBookEntry {
  id: string;
  kind: "opening" | "transfer_in" | "transfer_out";
  amount: Money;
  occurred_at: string;
  reference: string | null;
  note: string | null;
  recorded_by_id: string;
  recorded_by_name: string;
  recorded_at: string;
}

export const ENTRY_TEXT = { opening: "Opening balance", transfer_in: "Transfer in from head office", transfer_out: "Transfer back to head office" } as const;

interface Line {
  id: string;
  kind: CashBookLine["kind"];
  direction: "in" | "out";
  amount: number;
  currency: Money["currency"];
  at: string;
  description: string;
  reference: string | null;
  by: string;
  link: string | null;
}

export function entryLine(e: MockCashBookEntry): Line {
  return {
    id: e.id, kind: e.kind, direction: e.kind === "transfer_out" ? "out" : "in", amount: Number(e.amount.amount), currency: e.amount.currency, at: e.occurred_at,
    description: ENTRY_TEXT[e.kind] + (e.note ? `: ${e.note}` : ""), reference: e.reference, by: e.recorded_by_name, link: null,
  };
}

function allLines(db: MockDb): Line[] {
  const lines: Line[] = db.cashBookEntries.map(entryLine);
  for (const c of db.cashRequests) {
    if ((c.fulfilment ?? "cash_release") !== "cash_release") continue;
    for (const e of c.events) {
      if ((e.kind !== "released" && e.kind !== "balance_returned") || !e.amount) continue;
      const released = e.kind === "released";
      lines.push({
        id: e.id, kind: released ? "cash_released" : "balance_returned", direction: released ? "out" : "in", amount: Number(e.amount.amount), currency: e.amount.currency,
        at: e.occurred_at, description: `${released ? "Released" : "Returned"}: ${c.purpose} (${c.requested_by_name})`, reference: null, by: e.actor_name, link: `/cash?request=${c.id}`,
      });
    }
    for (const o of c.obligations ?? []) {
      if (o.settlement !== "refunded" || !o.into_site_cash || !o.amount) continue;
      lines.push({
        id: o.id, kind: "refund_received", direction: "in", amount: Number(o.amount.amount), currency: o.amount.currency, at: o.settled_at ?? o.raised_at,
        description: `Refund from ${o.supplier ?? "the supplier"}: ${c.purpose}`, reference: o.settlement_reference, by: o.settled_by_name ?? "", link: `/cash?request=${c.id}`,
      });
    }
  }
  for (const p of db.payPayments) {
    if (p.funding_source !== "site_cash") continue;
    const run = db.payRuns.find((r) => r.id === p.run_id);
    const name = run?.snapshot.find((s) => s.employee.id === p.employee_id)?.employee.name ?? "employee";
    lines.push({
      id: p.id, kind: "salary_paid", direction: "out", amount: Number(p.amount.amount), currency: p.amount.currency, at: p.recorded_at,
      description: `Pay to ${name} (${run?.period_from ?? ""} to ${run?.period_to ?? ""})`, reference: p.reference, by: p.recorded_by_name, link: run ? `/pay?run=${run.id}` : null,
    });
  }
  // The opening comes first on its own moment; then time order.
  return lines.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.kind === "opening" ? -1 : b.kind === "opening" ? 1 : 0) || a.id.localeCompare(b.id));
}

const m = (n: number, currency: Money["currency"]): Money => ({ amount: (Math.round(n * 100) / 100).toFixed(2), currency });

export function cashBook(db: MockDb, from: string, to: string): CashBook {
  const start = Date.parse(harareDayBounds(from).from);
  const end = Date.parse(harareDayBounds(to).from);
  const lines = allLines(db);
  const currencies = [...new Set<Money["currency"]>(["USD", ...lines.map((l) => l.currency)])].sort();
  const out: CashBookLine[] = [];
  const balances: CashBookBalance[] = [];
  for (const currency of currencies) {
    const opening = lines.find((l) => l.currency === currency && l.kind === "opening");
    let running: number | null = null;
    let periodIn = 0;
    let periodOut = 0;
    for (const l of lines.filter((x) => x.currency === currency)) {
      if (l === opening) running = l.amount;
      else if (running !== null) running += l.direction === "in" ? l.amount : -l.amount;
      const at = Date.parse(l.at);
      if (at >= start && at < end) {
        if (l.kind !== "opening") {
          if (l.direction === "in") periodIn += l.amount;
          else periodOut += l.amount;
        }
        out.push({
          id: l.id, kind: l.kind, direction: l.direction, amount: m(l.amount, currency), occurred_at: l.at, description: l.description, reference: l.reference,
          recorded_by_name: l.by, link: l.link, balance_after: running === null ? null : m(running, currency),
        });
      }
    }
    balances.push({
      currency, opened_at: opening?.at ?? null, opening: opening ? m(opening.amount, currency) : null, balance: running === null ? null : m(running, currency),
      period_in: m(periodIn, currency), period_out: m(periodOut, currency),
    });
  }
  out.sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at) || a.id.localeCompare(b.id));
  return { date_from: from, date_to: to, balances, lines: out };
}

/** The site's USD cash now, or null before an opening balance. */
export function siteCashUsd(db: MockDb): number | null {
  const lines = allLines(db).filter((l) => l.currency === "USD");
  const opening = lines.find((l) => l.kind === "opening");
  if (!opening) return null;
  let running = 0;
  let started = false;
  for (const l of lines) {
    if (l === opening) {
      started = true;
      running = l.amount;
    } else if (started) running += l.direction === "in" ? l.amount : -l.amount;
  }
  return Math.round(running * 100) / 100;
}
