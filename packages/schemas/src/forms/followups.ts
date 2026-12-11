import { z } from "zod";
import { Currency } from "../common";
import { ObligationKind } from "../cash";

/* additions.md §L: forms for changes after release, closures, supplier obligations, the cash book,
   diesel prices and hire overtime terms. Amounts are typed as text and checked here; the server is
   the authority for every rule (applyServerErrors maps its errors back to these fields). */

const amount = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, message)
    .refine((v) => Number(v) > 0, "More than 0");

const quantity = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, "Enter a number")
  .refine((v) => Number(v) > 0, "More than 0");

/** CQ-82: a change after release: the extra and why (the new total is worked out by the server). */
export const AmendCashForm = z.object({
  extra: amount("The extra amount, e.g. 50.00"),
  reason: z.string().trim().min(1, "Say why more money is needed").max(500),
});
export type AmendCashForm = z.infer<typeof AmendCashForm>;

/** CQ-82: an executive's decision on a change or a closure; a rejection needs a reason. */
export const FollowupDecisionForm = z
  .object({ decision: z.enum(["approve", "reject"]), note: z.string().trim().max(500).optional() })
  .superRefine((v, ctx) => {
    if (v.decision === "reject" && !v.note?.trim()) ctx.addIssue({ code: "custom", path: ["note"], message: "Say why it is rejected" });
  });
export type FollowupDecisionForm = z.infer<typeof FollowupDecisionForm>;

/** CQ-82: close quantities that will never arrive (the outstanding per item is the limit). */
export const ProposeClosureForm = z
  .object({
    lines: z.array(z.object({ line_index: z.number().int(), outstanding: z.number(), quantity: z.string().trim() })),
    reason: z.string().trim().min(1, "Say why it will not arrive").max(500),
  })
  .superRefine((v, ctx) => {
    let any = false;
    v.lines.forEach((l, i) => {
      if (!l.quantity) return;
      const n = Number(l.quantity);
      if (!(n > 0)) ctx.addIssue({ code: "custom", path: ["lines", i, "quantity"], message: "More than 0, or leave it empty" });
      else if (n > l.outstanding) ctx.addIssue({ code: "custom", path: ["lines", i, "quantity"], message: `At most ${l.outstanding} outstanding` });
      else any = true;
    });
    if (!any) ctx.addIssue({ code: "custom", path: ["lines"], message: "Enter what will not arrive for at least one item" });
  });
export type ProposeClosureForm = z.infer<typeof ProposeClosureForm>;

/** CQ-82: what the supplier owes. A replacement names an item and quantity; a refund or credit an amount. */
export const RaiseObligationForm = z
  .object({
    kind: ObligationKind,
    line_index: z.string(),
    quantity: z.string().trim(),
    amount: z.string().trim(),
    reason: z.string().trim().min(1, "Say what is owed and why").max(500),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "replacement") {
      if (v.line_index === "") ctx.addIssue({ code: "custom", path: ["line_index"], message: "Choose the item" });
      if (!quantity.safeParse(v.quantity).success) ctx.addIssue({ code: "custom", path: ["quantity"], message: "How many, e.g. 1" });
    } else if (!amount("x").safeParse(v.amount).success) ctx.addIssue({ code: "custom", path: ["amount"], message: "The amount owed, e.g. 20.00" });
  });
export type RaiseObligationForm = z.infer<typeof RaiseObligationForm>;

/** CQ-82: how an obligation was settled. A refund needs a reference or "handed to the cashier". */
export const SettleObligationForm = z
  .object({
    settlement: z.enum(["replaced", "refunded", "credited"]),
    reference: z.string().trim().max(80),
    into_site_cash: z.boolean(),
    note: z.string().trim().max(500),
  })
  .superRefine((v, ctx) => {
    if (v.settlement === "refunded" && !v.reference && !v.into_site_cash) ctx.addIssue({ code: "custom", path: ["reference"], message: "A reference, or tick 'handed to the cashier'" });
  });
export type SettleObligationForm = z.infer<typeof SettleObligationForm>;

export const WaiveObligationForm = z.object({ reason: z.string().trim().min(1, "Say why nothing more is owed").max(500) });
export type WaiveObligationForm = z.infer<typeof WaiveObligationForm>;

/** CQ-83: the opening balance (once per currency) or a transfer in from / back to head office. */
export const CashBookEntryForm = z
  .object({
    kind: z.enum(["opening", "transfer_in", "transfer_out"]),
    amount: amount("The amount, e.g. 1500.00"),
    currency: Currency,
    occurred_at: z.string().min(1, "When was it?"),
    reference: z.string().trim().max(80),
    note: z.string().trim().max(300),
  })
  .superRefine((v, ctx) => {
    if (v.kind !== "opening" && !v.reference) ctx.addIssue({ code: "custom", path: ["reference"], message: "Bank or voucher reference" });
  });
export type CashBookEntryForm = z.infer<typeof CashBookEntryForm>;

/** CQ-84: a diesel delivery's price from its quotation or invoice. */
export const FuelPriceForm = z.object({
  kind: z.enum(["quotation", "invoice"]),
  supplier: z.string().trim().min(1, "Who supplied it?").max(120),
  reference: z.string().trim().min(1, "Invoice or quotation number").max(80),
  document_date: z.iso.date({ error: "The document's date" }),
  usd_per_l: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,4})?$/, "USD per litre, e.g. 1.55")
    .refine((v) => Number(v) > 0, "More than 0"),
});
export type FuelPriceForm = z.infer<typeof FuelPriceForm>;

/** CQ-86: structured overtime terms: an overtime rate or a multiplier of the normal rate, not both. */
export const OvertimeTermsForm = z
  .object({
    effective_from: z.iso.date({ error: "From which day?" }),
    included_hours_per_day: z
      .string()
      .trim()
      .regex(/^\d+(\.\d+)?$/, "Hours a day, e.g. 8")
      .refine((v) => Number(v) > 0 && Number(v) <= 24, "Between 0 and 24"),
    hours_basis: z.enum(["working", "chargeable"]),
    pay_as: z.enum(["multiplier", "rate"]),
    multiplier: z.string().trim(),
    overtime_rate: z.string().trim(),
    rounding: z.enum(["none", "quarter_hour", "half_hour", "hour"]),
    note: z.string().trim().max(300),
  })
  .superRefine((v, ctx) => {
    if (v.pay_as === "multiplier" && !(Number(v.multiplier) > 0 && Number(v.multiplier) <= 10)) ctx.addIssue({ code: "custom", path: ["multiplier"], message: "e.g. 1.5 (up to 10)" });
    if (v.pay_as === "rate" && !amount("x").safeParse(v.overtime_rate).success) ctx.addIssue({ code: "custom", path: ["overtime_rate"], message: "The overtime rate an hour, e.g. 60.00" });
  });
export type OvertimeTermsForm = z.infer<typeof OvertimeTermsForm>;
