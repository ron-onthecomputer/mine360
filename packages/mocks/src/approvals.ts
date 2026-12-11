import {
  compareMoney,
  money,
  type CashApproval,
  type CashApprovalStatus,
  type CashRequest,
  type ExchangeRateUsed,
  type Money,
} from "@mine360/schemas";
import { harareDate } from "./clock";
import type { MockDb } from "./types";

/**
 * ADD-60…62a (additions.md, CQ-72): who must approve cash outside the budget.
 * - Within an approved budget line nobody does: the System approves (ADD-39), required 0.
 * - Otherwise the full total in USD decides: up to the limit one executive, above it two different
 *   executives (any two; there is no lead executive).
 * - One purchase is never split (ADD-62, additions.md §L): a new request from the same requester,
 *   category and named supplier within 48 hours of an open one is refused (`openPurchase`); the fifth
 *   refusal in 30 days tells the executives.
 * - A ZWG amount is assessed at the RBZ rate recorded for its day or the 6 days before; with none,
 *   the request cannot be approved (ADD-62a).
 */
export const APPROVAL_LIMIT_USD = money("500.00", "USD");
export const SPLIT_WINDOW_MS = 48 * 3_600_000;
export const RATE_MAX_AGE_DAYS = 7;

export const requestedAt = (request: CashRequest): string => request.events[0]?.occurred_at ?? "";

function addDaysTo(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The newest rate recorded for `date` or the 6 days before it, or null. */
export function rateFor(db: MockDb, date: string): ExchangeRateUsed | null {
  const oldest = addDaysTo(date, -(RATE_MAX_AGE_DAYS - 1));
  const rate = db.exchangeRates
    .filter((r) => r.date <= date && r.date >= oldest)
    .sort((a, b) => b.date.localeCompare(a.date) || b.recorded_at.localeCompare(a.recorded_at))[0];
  return rate ? { zwg_per_usd: rate.zwg_per_usd, date: rate.date, source: rate.source } : null;
}

/** A money amount in USD on a day: USD as is; ZWG at the day's rate (2 decimals); null without a rate. */
export function inUsd(db: MockDb, amount: Money, date: string): { usd: Money | null; rate: ExchangeRateUsed | null } {
  if (amount.currency === "USD") return { usd: amount, rate: null };
  const rate = rateFor(db, date);
  if (!rate) return { usd: null, rate: null };
  const usd = Math.round((Number(amount.amount) / Number(rate.zwg_per_usd)) * 100) / 100;
  return { usd: money(usd.toFixed(2), "USD"), rate };
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

const OPEN_STATES: readonly CashRequest["state"][] = ["requested", "approved", "released", "partially_accounted"];

/**
 * ADD-62 (additions.md §L): the open request a new one would split: same requester, category and named
 * supplier within 48 h, still open and decided by executives. Without a supplier nothing is refused.
 */
export function openPurchase(db: MockDb, input: { requesterId: string; category: string; supplier?: string | null; now: string }): CashRequest | undefined {
  if (!norm(input.supplier)) return undefined;
  const at = Date.parse(input.now);
  return [...db.cashRequests]
    .reverse()
    .find(
      (c) =>
        OPEN_STATES.includes(c.state) &&
        (c.approval?.required ?? 1) > 0 &&
        db.cashRequesters[c.id] === input.requesterId &&
        c.category === input.category &&
        norm(c.supplier) === norm(input.supplier) &&
        at - Date.parse(requestedAt(c)) <= SPLIT_WINDOW_MS,
    );
}

/**
 * The approval status of a request's current version. Approvals already given to this version are
 * kept; a new version starts with none (ADD-63).
 */
export function assessApproval(db: MockDb, request: CashRequest, approvals: CashApproval[] = []): CashApprovalStatus {
  const date = harareDate(new Date(requestedAt(request)));
  const own = inUsd(db, request.amount, date);
  if (request.budget_check?.within) {
    return {
      required: 0, reason: "within_budget", limit_usd: APPROVAL_LIMIT_USD, total_usd: own.usd, combined_total_usd: own.usd,
      combined_with: [], rate: own.rate, approvals: [], blocked_reason: null,
    };
  }
  const blocked =
    own.usd === null
      ? `No ZWG rate recorded for ${date} or the 6 days before: the cashier or an executive records the RBZ rate first.`
      : null;
  return {
    required: own.usd && compareMoney(own.usd, APPROVAL_LIMIT_USD) > 0 ? 2 : 1,
    reason: request.budget_check?.budget ? "over_budget" : "unplanned",
    limit_usd: APPROVAL_LIMIT_USD,
    total_usd: own.usd,
    combined_total_usd: own.usd,
    combined_with: [],
    rate: own.rate,
    approvals,
    blocked_reason: blocked,
  };
}
