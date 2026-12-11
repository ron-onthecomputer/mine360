import { z } from "zod";
import { PersonRef } from "./attendance";
import { CashBudgetCheck } from "./budget";
import { Currency, DecimalString, Id, IsoDate, IsoDateTime, Money, PageParams } from "./common";

/* ------------------------------------------------------------------------------------------ */
/* Pay terms (ADD-73), pay runs and "My pay" (ADD-74), additions.md Phase 8. CONTRACT-PROPOSAL (CQ-78) */
/* ------------------------------------------------------------------------------------------ */

export const PAY_BASES = ["hourly", "daily", "monthly", "output"] as const;
export const PayBasis = z.enum(PAY_BASES);
export type PayBasis = z.infer<typeof PayBasis>;

/** ADD-73: what an employee is paid, from when. Restricted: pay.manage and pay.approve only. */
export const PayTerms = z.object({
  id: Id,
  employee: PersonRef,
  basis: PayBasis,
  rate: Money,
  /** Output basis: what the rate is per (e.g. "t"). */
  output_unit: z.string().nullable(),
  effective_from: IsoDate,
  /** The day before the next terms start; null while current. */
  effective_to: IsoDate.nullable(),
  set_by_name: z.string(),
  set_at: IsoDateTime,
});
export type PayTerms = z.infer<typeof PayTerms>;

export const PayTermsListParams = PageParams.extend({ employee_id: Id.optional() });
export type PayTermsListParams = z.infer<typeof PayTermsListParams>;

// CONTRACT-PROPOSAL (CQ-78): POST /pay-terms (pay.manage). New terms close the previous ones.
export const CreatePayTermsRequest = z.object({
  employee_id: Id,
  basis: PayBasis,
  currency: Currency,
  rate: DecimalString,
  output_unit: z.string().trim().max(16).optional(),
  effective_from: IsoDate,
});
export type CreatePayTermsRequest = z.infer<typeof CreatePayTermsRequest>;

export const PAY_ADJUSTMENT_KINDS = ["overtime", "allowance", "advance", "deduction"] as const;
export const PayAdjustmentKind = z.enum(PAY_ADJUSTMENT_KINDS);
export type PayAdjustmentKind = z.infer<typeof PayAdjustmentKind>;

/** Overtime and allowances add; advances and deductions take away. Entered as records, never invented. */
export const PayAdjustment = z.object({
  id: Id,
  kind: PayAdjustmentKind,
  amount: Money,
  note: z.string(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type PayAdjustment = z.infer<typeof PayAdjustment>;

export const PAY_METHODS = ["cash", "bank_transfer", "mobile_money"] as const;
export const PayMethod = z.enum(PAY_METHODS);
export type PayMethod = z.infer<typeof PayMethod>;

// CONTRACT-PROPOSAL (CQ-83): additions.md §L the cashier pays from site cash (reduces the cash book);
// head-office pay is recorded but does not touch site cash.
export const FUNDING_SOURCES = ["site_cash", "head_office"] as const;
export const FundingSource = z.enum(FUNDING_SOURCES);
export type FundingSource = z.infer<typeof FundingSource>;

export const PayPayment = z.object({
  id: Id,
  amount: Money,
  date: IsoDate,
  reference: z.string(),
  method: PayMethod,
  funding_source: FundingSource,
  paid_by_name: z.string(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type PayPayment = z.infer<typeof PayPayment>;

/**
 * ADD-74: one employee's pay for the period. Days present are counted once per date however many
 * shifts or tasks overlap; hours come from clock-in to clock-out. Without pay terms the amounts are
 * null ("Pay terms not set"), never 0.
 */
export const PayLine = z.object({
  employee: PersonRef,
  basis: PayBasis.nullable(),
  days_present: z.number().int().nonnegative(),
  hours_clocked: z.number().nonnegative(),
  /** Output basis: measured tonnes of the machines this person operated; null otherwise. */
  output: z.number().nonnegative().nullable(),
  base: Money.nullable(),
  adjustments: z.array(PayAdjustment),
  amount_due: Money.nullable(),
  paid: Money.nullable(),
  balance: Money.nullable(),
  payments: z.array(PayPayment),
  breakdown: z.array(z.string()),
  /** Why no amount is shown, e.g. "Pay terms not set". */
  missing: z.string().nullable(),
});
export type PayLine = z.infer<typeof PayLine>;

export const PayTotal = z.object({ currency: Currency, due: Money, paid: Money, outstanding: Money });
export type PayTotal = z.infer<typeof PayTotal>;

export const PayRunEvent = z.object({ kind: z.string(), actor_name: z.string(), at: IsoDateTime, note: z.string().nullable() });
export type PayRunEvent = z.infer<typeof PayRunEvent>;

/** Prepared by the Site manager; approved by an executive (not the preparer); then paid. */
export const PayRun = z.object({
  id: Id,
  period_from: IsoDate,
  /** Inclusive. */
  period_to: IsoDate,
  status: z.enum(["prepared", "approved", "paid"]),
  version: z.number().int().positive(),
  lines: z.array(PayLine),
  totals: z.array(PayTotal),
  employees_without_terms: z.number().int().nonnegative(),
  prepared_by_name: z.string(),
  prepared_at: IsoDateTime,
  approved_by_name: z.string().nullable(),
  approved_at: IsoDateTime.nullable(),
  /** ADD-67: who did what, when; read only. */
  history: z.array(PayRunEvent),
  // CONTRACT-PROPOSAL (CQ-81): additions.md §L above the limit two different executives approve; a ZWG
  // total without a rate needs two. Approvals of the current version.
  approvals_required: z.number().int().min(1).max(2),
  approvals: z.array(z.object({ by_name: z.string(), at: IsoDateTime })),
  limit_usd: Money,
  total_usd: Money.nullable(),
  // CONTRACT-PROPOSAL (CQ-83): the salaries line of the approved budget the run is paid from.
  budget_check: CashBudgetCheck.nullable(),
});
export type PayRun = z.infer<typeof PayRun>;

// CONTRACT-PROPOSAL (CQ-78): GET|POST /pay-runs, GET /pay-runs/{id} (pay.manage, pay.approve)
export const CreatePayRunRequest = z.object({ period_from: IsoDate, period_to: IsoDate });
export type CreatePayRunRequest = z.infer<typeof CreatePayRunRequest>;

/** POST /pay-runs/{id}/adjustments (pay.manage). After approval it needs approval again (ADD-63). */
export const CreatePayAdjustmentRequest = z.object({
  employee_id: Id,
  kind: PayAdjustmentKind,
  amount: DecimalString,
  note: z.string().trim().min(1).max(300),
});
export type CreatePayAdjustmentRequest = z.infer<typeof CreatePayAdjustmentRequest>;

/** POST /pay-runs/{id}/payments (pay.manage): only once approved; never more than the balance. */
export const CreatePayPaymentRequest = z.object({
  employee_id: Id,
  amount: DecimalString,
  date: IsoDate,
  reference: z.string().trim().min(1).max(80),
  method: PayMethod,
  funding_source: FundingSource,
  /** Who paid, for head-office pay (a name or "Head office"); site cash is paid by the cashier recording it. */
  paid_by: z.string().trim().max(120).optional(),
});
export type CreatePayPaymentRequest = z.infer<typeof CreatePayPaymentRequest>;

/** GET /me/pay — the signed-in person's own lines from approved pay runs, newest first. */
// CONTRACT-PROPOSAL (CQ-78)
export const MyPayLine = z.object({
  pay_run_id: Id,
  period_from: IsoDate,
  period_to: IsoDate,
  approved_at: IsoDateTime,
  line: PayLine,
});
export type MyPayLine = z.infer<typeof MyPayLine>;
