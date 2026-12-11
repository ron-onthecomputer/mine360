import { z } from "zod";
import { Currency, DecimalString, Id, IsoDate, IsoDateTime, Money, PageParams } from "./common";

/* ------------------------------------------------------------------------------------------ */
/* Rented machines: hire agreements, verified chargeable time, invoices and payments (ADD-78)   */
/* additions.md Phase 6. CONTRACT-PROPOSAL (CQ-76)                                             */
/* ------------------------------------------------------------------------------------------ */

export const HIRE_RATE_BASES = ["hourly", "daily", "weekly", "other"] as const;
export const HireRateBasis = z.enum(HIRE_RATE_BASES);
export type HireRateBasis = z.infer<typeof HireRateBasis>;

/** How standby time is charged: not at all, at the full rate, or at a part of it (standby_pct). */
export const HIRE_STANDBY_RULES = ["not_charged", "full_rate", "part_rate"] as const;
export const HireStandbyRule = z.enum(HIRE_STANDBY_RULES);
export type HireStandbyRule = z.infer<typeof HireStandbyRule>;

export const HIRE_BREAKDOWN_RULES = ["not_charged", "charged"] as const;
export const HireBreakdownRule = z.enum(HIRE_BREAKDOWN_RULES);
export type HireBreakdownRule = z.infer<typeof HireBreakdownRule>;

export const HireParty = z.enum(["owner", "site"]);
export type HireParty = z.infer<typeof HireParty>;

/**
 * ADD-78: one machine's hire agreement. Chargeable time follows these rules, never all elapsed time.
 * Hire cost stays apart from fuel and running costs.
 */
export const HireAgreement = z.object({
  id: Id,
  equipment: z.object({ id: Id, code: z.string() }),
  supplier: z.string(),
  reference: z.string(),
  /** Where the signed agreement is kept (file name, folder or link text). */
  document: z.string().nullable(),
  starts_on: IsoDate,
  ends_on: IsoDate.nullable(),
  rate: Money,
  rate_basis: HireRateBasis,
  /** For "other": how the rate is applied, in words; the cost is then not calculated. */
  rate_basis_note: z.string().nullable(),
  /** Hourly basis: hours charged per day at least (a minimum charge); null = none. */
  minimum_hours_per_day: z.number().nonnegative().nullable(),
  standby_rule: HireStandbyRule,
  /** For part_rate: the percentage of the rate charged for standby time. */
  standby_pct: z.number().positive().max(100).nullable(),
  breakdown_rule: HireBreakdownRule,
  /** How overtime is charged, in the agreement's words; not calculated. */
  overtime_rule: z.string().nullable(),
  fuel_by: HireParty,
  maintenance_by: HireParty,
  opening_meter_h: z.number().nonnegative().nullable(),
  closing_meter_h: z.number().nonnegative().nullable(),
  status: z.enum(["active", "ended"]),
  created_by_name: z.string(),
  created_at: IsoDateTime,
});
export type HireAgreement = z.infer<typeof HireAgreement>;

/** A day's time on a hired machine. Only verified entries count towards the cost incurred. */
export const HireTimeEntry = z.object({
  id: Id,
  date: IsoDate,
  meter_start_h: z.number().nonnegative().nullable(),
  meter_end_h: z.number().nonnegative().nullable(),
  working_h: z.number().nonnegative(),
  standby_h: z.number().nonnegative(),
  breakdown_h: z.number().nonnegative(),
  note: z.string().nullable(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
  /** A different person verifies (never the one who recorded). */
  verified_by_name: z.string().nullable(),
  verified_at: IsoDateTime.nullable(),
  /** Chargeable time under the agreement: hours (hourly) or days (daily, weekly pro rata). */
  chargeable: z.object({ quantity: z.number().nonnegative(), unit: z.enum(["h", "day"]) }),
  /** Null when the rate basis is "other" (not calculated). */
  cost: Money.nullable(),
  /** How the chargeable time and cost were worked out. */
  basis: z.array(z.string()),
  // CONTRACT-PROPOSAL (CQ-86): additions.md §L overtime hours under the terms in force that day (null: no terms).
  overtime_h: z.number().nonnegative().nullable(),
});
export type HireTimeEntry = z.infer<typeof HireTimeEntry>;

export const HireInvoice = z.object({
  id: Id,
  reference: z.string(),
  date: IsoDate,
  amount: Money,
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type HireInvoice = z.infer<typeof HireInvoice>;

export const HirePayment = z.object({
  id: Id,
  reference: z.string(),
  date: IsoDate,
  amount: Money,
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type HirePayment = z.infer<typeof HirePayment>;

/**
 * Totals in the agreement's currency. Productive hours (working) stand beside chargeable time; cost
 * incurred is from verified entries only; balance = invoiced − paid.
 */
export const HireTotals = z.object({
  // CONTRACT-PROPOSAL (CQ-86): verified overtime hours (null when the agreement has no overtime terms).
  overtime_h: z.number().nonnegative().nullable(),
  productive_h: z.number().nonnegative(),
  chargeable: z.object({ quantity: z.number().nonnegative(), unit: z.enum(["h", "day"]) }),
  /** Null when the rate basis is "other". */
  cost_incurred: Money.nullable(),
  unverified_entries: z.number().int().nonnegative(),
  invoiced: Money,
  paid: Money,
  balance: Money,
});
export type HireTotals = z.infer<typeof HireTotals>;

// CONTRACT-PROPOSAL (CQ-76): GET /hire-agreements/{id}
/**
 * CONTRACT-PROPOSAL (CQ-86): additions.md §L structured overtime terms from a date (append-only; the
 * newest in force on a day applies). Hours beyond the included hours a day, counted on the agreed basis
 * and rounded up as agreed, are charged at an overtime rate or a multiple of the hourly rate.
 */
export const HireOvertimeTerms = z.object({
  id: Id,
  effective_from: IsoDate,
  included_hours_per_day: z.number().positive().max(24),
  hours_basis: z.enum(["working", "chargeable"]),
  overtime_rate: Money.nullable(),
  multiplier: z.number().positive().nullable(),
  rounding: z.enum(["none", "quarter_hour", "half_hour", "hour"]),
  note: z.string().nullable(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type HireOvertimeTerms = z.infer<typeof HireOvertimeTerms>;

/** POST /hire-agreements/{id}/overtime-terms (equipment.register.edit) → HireAgreementDetail. */
export const CreateHireOvertimeTermsRequest = z.object({
  effective_from: IsoDate,
  included_hours_per_day: z.number().positive().max(24),
  hours_basis: z.enum(["working", "chargeable"]),
  overtime_rate: DecimalString.optional(),
  multiplier: z.number().positive().max(10).optional(),
  rounding: z.enum(["none", "quarter_hour", "half_hour", "hour"]),
  note: z.string().trim().max(300).optional(),
});
export type CreateHireOvertimeTermsRequest = z.infer<typeof CreateHireOvertimeTermsRequest>;

export const HireAgreementDetail = z.object({
  overtime_terms: z.array(HireOvertimeTerms),
  agreement: HireAgreement,
  entries: z.array(HireTimeEntry),
  invoices: z.array(HireInvoice),
  payments: z.array(HirePayment),
  totals: HireTotals,
});
export type HireAgreementDetail = z.infer<typeof HireAgreementDetail>;

/** GET /hire-agreements?equipment_id= — the agreements with their totals. */
// CONTRACT-PROPOSAL (CQ-76)
export const HireAgreementSummary = z.object({ agreement: HireAgreement, totals: HireTotals });
export type HireAgreementSummary = z.infer<typeof HireAgreementSummary>;

export const HireAgreementListParams = PageParams.extend({ equipment_id: Id.optional() });
export type HireAgreementListParams = z.infer<typeof HireAgreementListParams>;

/** POST /hire-agreements (equipment.register.edit). One active agreement per machine. */
// CONTRACT-PROPOSAL (CQ-76)
export const CreateHireAgreementRequest = z.object({
  equipment_id: Id,
  supplier: z.string().trim().min(1).max(120),
  reference: z.string().trim().min(1).max(80),
  document: z.string().trim().max(200).optional(),
  starts_on: IsoDate,
  ends_on: IsoDate.optional(),
  currency: Currency,
  rate: DecimalString,
  rate_basis: HireRateBasis,
  rate_basis_note: z.string().trim().max(200).optional(),
  minimum_hours_per_day: z.number().nonnegative().max(24).optional(),
  standby_rule: HireStandbyRule,
  standby_pct: z.number().positive().max(100).optional(),
  breakdown_rule: HireBreakdownRule,
  overtime_rule: z.string().trim().max(300).optional(),
  fuel_by: HireParty,
  maintenance_by: HireParty,
  opening_meter_h: z.number().nonnegative().optional(),
});
export type CreateHireAgreementRequest = z.infer<typeof CreateHireAgreementRequest>;

/** POST /hire-agreements/{id}/time-entries (equipment.register.edit). One entry per day. */
// CONTRACT-PROPOSAL (CQ-76)
export const CreateHireTimeEntryRequest = z.object({
  date: IsoDate,
  meter_start_h: z.number().nonnegative().optional(),
  meter_end_h: z.number().nonnegative().optional(),
  working_h: z.number().nonnegative().max(24),
  standby_h: z.number().nonnegative().max(24),
  breakdown_h: z.number().nonnegative().max(24),
  note: z.string().trim().max(300).optional(),
});
export type CreateHireTimeEntryRequest = z.infer<typeof CreateHireTimeEntryRequest>;

/** POST /hire-agreements/{id}/invoices | /payments (cost.record). */
// CONTRACT-PROPOSAL (CQ-76)
export const RecordHireMoneyRequest = z.object({
  reference: z.string().trim().min(1).max(80),
  date: IsoDate,
  amount: DecimalString,
});
export type RecordHireMoneyRequest = z.infer<typeof RecordHireMoneyRequest>;

/** POST /hire-agreements/{id}/end (equipment.register.edit): the machine goes back to its owner. */
// CONTRACT-PROPOSAL (CQ-76)
export const EndHireAgreementRequest = z.object({ ends_on: IsoDate, closing_meter_h: z.number().nonnegative().optional() });
export type EndHireAgreementRequest = z.infer<typeof EndHireAgreementRequest>;
