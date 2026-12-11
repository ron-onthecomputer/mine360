// additions.md §L (CQ-82): what happens to a request after its money is out. Backend: app/modules/cash/followups.py.
// - Changes after release: the released amount stays; a linked amendment (extra, new total) is approved
//   at the level of the new total (or by the System within the request's own budget line) before the
//   cashier releases the extra.
// - Goods that will never arrive: the Site manager proposes closing them; an executive decides.
// - What a supplier owes (replacement, refund, credit) stays open until settled or waived.
import type { CashRequest, Money } from "@mine360/schemas";
import { problem } from "./problems";

export const RELEASED_STATES: readonly CashRequest["state"][] = ["released", "partially_accounted", "accounted"];

/** The change waiting to be decided or released, if any (only the newest can be). */
export function pendingAmendment(request: CashRequest) {
  const latest = (request.amendments ?? []).at(-1);
  return latest && (latest.status === "requested" || latest.status === "approved") ? latest : undefined;
}

/**
 * The cashier releases an approved change's extra through the usual release. Returns false when there
 * is none, so the normal release applies.
 */
export function releaseExtra(request: CashRequest, reference: string | null | undefined, addEvent: (amount: Money, note: string) => void): boolean {
  const a = pendingAmendment(request);
  if (!a || !RELEASED_STATES.includes(request.state)) return false;
  if (a.status !== "approved") throw problem("SEQUENCE_VIOLATION", "The change waits for approval before its money is released.");
  if (request.fulfilment === "direct_purchase" && !reference?.trim()) {
    throw problem("VALIDATION_ERROR", "Enter the payment reference.", [{ field: "reference", message: "Bank, mobile-money or cheque reference" }]);
  }
  const extra = Number(a.extra.amount);
  request.released = { amount: (Number(request.released.amount) + extra).toFixed(2), currency: request.released.currency };
  a.status = "released";
  addEvent(a.extra, [`Extra for change ${a.version}: ${a.reason}`, reference?.trim() ? `Ref ${reference.trim()}` : null].filter(Boolean).join(". "));
  return true;
}

/** The value of `quantity` of an item at its ordered price (null without a quantity). */
export function lineValue(request: CashRequest, index: number, quantity: number): number | null {
  const line = request.lines?.[index];
  if (!line?.quantity) return null;
  return Math.round((Number(line.amount.amount) / line.quantity) * quantity * 100) / 100;
}
