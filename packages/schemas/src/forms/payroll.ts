import { z } from "zod";
import { Currency } from "../common";
import { FundingSource, PayAdjustmentKind, PayBasis, PayMethod } from "../payroll";

const amount = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, message)
    .refine((v) => Number(v) > 0, "More than 0");

/** ADD-73: an employee's pay terms from a date. No invented rates: every figure is entered. */
export const PayTermsForm = z
  .object({
    employee_id: z.string().min(1, "Choose the employee"),
    basis: PayBasis,
    currency: Currency,
    rate: amount("The rate, e.g. 15.00"),
    output_unit: z.string().trim().max(16).optional(),
    effective_from: z.iso.date({ error: "Choose the start date" }),
  })
  .superRefine((v, ctx) => {
    if (v.basis === "output" && !v.output_unit?.trim()) ctx.addIssue({ code: "custom", path: ["output_unit"], message: "Say what the rate is per, e.g. t" });
  });
export type PayTermsForm = z.infer<typeof PayTermsForm>;

export const PayRunForm = z
  .object({ period_from: z.iso.date({ error: "Choose the first day" }), period_to: z.iso.date({ error: "Choose the last day" }) })
  .refine((v) => v.period_to >= v.period_from, { path: ["period_to"], message: "Cannot be before the first day" });
export type PayRunForm = z.infer<typeof PayRunForm>;

export const PayAdjustmentForm = z.object({
  employee_id: z.string().min(1, "Choose the employee"),
  kind: PayAdjustmentKind,
  amount: amount("The amount, e.g. 5.00"),
  note: z.string().trim().min(1, "Say what it is for").max(300),
});
export type PayAdjustmentForm = z.infer<typeof PayAdjustmentForm>;

export const PayPaymentForm = z
  .object({
    amount: amount("The amount paid, e.g. 50.00"),
    date: z.iso.date({ error: "Choose the date" }),
    reference: z.string().trim().min(1, "Give the reference (receipt, transfer or EcoCash number)").max(80),
    method: PayMethod,
    // additions.md §L: site cash (the cashier) or head office (who paid is named).
    funding_source: FundingSource,
    paid_by: z.string().trim().max(120),
  })
  .superRefine((v, ctx) => {
    if (v.funding_source === "head_office" && !v.paid_by) ctx.addIssue({ code: "custom", path: ["paid_by"], message: "Name who paid (or Head office)" });
  });
export type PayPaymentForm = z.infer<typeof PayPaymentForm>;
