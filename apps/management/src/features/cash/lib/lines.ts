import { cashTotalPreview } from "@mine360/domain";
import type { CashRequestForm } from "@mine360/schemas";

export type LinesForm = Pick<CashRequestForm, "lines" | "charges">;

/** The request body's amount, items and charges from the form (the server checks the sum). */
export function linesBody(v: LinesForm, currency: "USD" | "ZWG") {
  const amount = cashTotalPreview([...v.lines.map((l) => l.amount), ...v.charges.map((c) => c.amount)]);
  return {
    amount: { amount, currency },
    lines: v.lines.map((l) => ({
      description: l.description.trim(),
      amount: { amount: l.amount, currency },
      // ADD-65: goods carry a quantity (and unit), so deliveries can be partial.
      ...(l.quantity ? { quantity: Number(l.quantity) } : {}),
      ...(l.quantity && l.unit?.trim() ? { unit: l.unit.trim() } : {}),
    })),
    charges: v.charges.map((c) => ({ kind: c.kind, ...(c.description?.trim() ? { description: c.description.trim() } : {}), amount: { amount: c.amount, currency } })),
  };
}
