import { z } from "zod";
import { DecimalString, Id, IsoDate, IsoDateTime, Money, PageParams, PeriodParams } from "./common";

export const FuelTank = z.object({
  id: Id,
  name: z.string(),
  capacity_l: z.number().nonnegative(),
  book_balance_l: z.number(),
  last_count: z.object({ litres: z.number().nonnegative(), counted_at: IsoDateTime }).nullish(),
});
export type FuelTank = z.infer<typeof FuelTank>;

export const FUEL_MOVEMENT_KINDS = ["delivery", "issue", "count_adjustment"] as const;
export const FuelMovementKind = z.enum(FUEL_MOVEMENT_KINDS);
export type FuelMovementKind = z.infer<typeof FuelMovementKind>;

/** One line of the diesel ledger (INV-18). */
// CONTRACT-PROPOSAL (CQ-61): what one fuel issue buys (ADD-26), an estimate with its assumptions,
// never a ledger figure (INV-18). usable = level after − low-fuel threshold; working hours =
// (usable − travel there and back − idle) ÷ working L/h; output = hours × cycles/h × bucket × fill × density.
export const IssueEstimate = z.object({
  level_after_l: z.number(),
  usable_l: z.number(),
  travel_l: z.number(),
  idle_l: z.number(),
  working_h: z.number().nullable(),
  next_refill_at: IsoDateTime.nullable(),
  expected_output_t: z.number().nullable(),
  assumptions: z.array(z.string()),
  available: z.boolean(),
});
export type IssueEstimate = z.infer<typeof IssueEstimate>;

/**
 * CONTRACT-PROPOSAL (CQ-84): additions.md §L a delivery's price from its supplier document. The Fuel
 * Controller records it; the cashier (never the recorder) verifies it. A quotation supports approval,
 * the invoice reconciliation; both are kept and the newest invoice is used.
 */
export const FuelPrice = z.object({
  id: Id,
  movement_id: Id,
  kind: z.enum(["quotation", "invoice"]),
  supplier: z.string(),
  reference: z.string(),
  document_date: IsoDate,
  usd_per_l: DecimalString,
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
  verified_by_name: z.string().nullable(),
  verified_at: IsoDateTime.nullable(),
});
export type FuelPrice = z.infer<typeof FuelPrice>;

/** POST /fuel/movements/{id}/prices (fuel.issue) → FuelPrice; also inline as `price` on a delivery. POST /fuel/prices/{id}/verify (receipt.verify). */
export const FuelPriceInput = z.object({
  kind: z.enum(["quotation", "invoice"]),
  supplier: z.string().trim().min(1).max(120),
  reference: z.string().trim().min(1).max(80),
  document_date: IsoDate,
  usd_per_l: DecimalString.refine((v) => Number(v) > 0, "More than 0"),
});
export type FuelPriceInput = z.infer<typeof FuelPriceInput>;

/** Litres still in a tank from one delivery, oldest first; no price = "not recorded" (never 0). */
export const StockLayer = z.object({
  movement_id: Id.nullable(),
  delivered_at: IsoDateTime.nullable(),
  supplier: z.string().nullable(),
  reference: z.string().nullable(),
  litres: z.number(),
  usd_per_l: DecimalString.nullable(),
  price_kind: z.enum(["quotation", "invoice"]).nullable(),
  verified: z.boolean(),
  value: Money.nullable(),
});
export type StockLayer = z.infer<typeof StockLayer>;

/** GET /fuel/stock-value (fuel.view): each tank's stock at its delivery prices, oldest delivery first. */
// CONTRACT-PROPOSAL (CQ-84)
export const TankStockValue = z.object({
  tank_id: Id,
  name: z.string(),
  book_balance_l: z.number(),
  priced_l: z.number(),
  unpriced_l: z.number(),
  value: Money,
  layers: z.array(StockLayer),
});
export type TankStockValue = z.infer<typeof TankStockValue>;

export const FuelMovement = z.object({
  id: Id,
  tank_id: Id,
  kind: FuelMovementKind,
  litres: z.number(),
  equipment_code: z.string().nullish(),
  deployment_id: Id.nullish(),
  occurred_at: IsoDateTime,
  recorded_by_name: z.string(),
  evidence: z.string().nullish(),
  level_after_l: z.number().nullish(),
  issue_estimate: IssueEstimate.nullish(),
  // CONTRACT-PROPOSAL (CQ-68): ADD-58 an issue that took the machine past its planned litres for the
  // day: recorded, and flagged for the Boss.
  beyond_plan: z.boolean().nullish(),
  // CONTRACT-PROPOSAL (CQ-84): a delivery's prices, oldest first.
  prices: z.array(FuelPrice).nullish(),
});
export type FuelMovement = z.infer<typeof FuelMovement>;

// CONTRACT-PROPOSAL: POST /fuel/movements body is not spelled out. Proposed = FuelMovement minus
// server-set fields, with the machine referenced by id. Physical counts go to POST /fuel/counts.
export const CreateFuelMovementRequest = z.object({
  tank_id: Id,
  kind: z.enum(["delivery", "issue"]),
  litres: z.number().positive(),
  equipment_id: Id.optional(),
  deployment_id: Id.optional(),
  occurred_at: IsoDateTime,
  evidence: z.string().optional(),
  // CONTRACT-PROPOSAL (CQ-61): the machine's tank level just after the issue (improves the estimate).
  level_after_l: z.number().nonnegative().optional(),
  // CONTRACT-PROPOSAL (CQ-84): a delivery's price from its supplier document.
  price: FuelPriceInput.optional(),
});
export type CreateFuelMovementRequest = z.infer<typeof CreateFuelMovementRequest>;

// CONTRACT-PROPOSAL: POST /fuel/counts body/response not spelled out. Proposed body below;
// response = the updated FuelTank.
export const CreateFuelCountRequest = z.object({
  tank_id: Id,
  litres: z.number().nonnegative(),
  counted_at: IsoDateTime,
});
export type CreateFuelCountRequest = z.infer<typeof CreateFuelCountRequest>;

/** Separate columns, never merged (INV-18). sensor_l is null when no sensor exists. */
export const FuelReconRow = z.object({
  equipment_code: z.string(),
  date: z.iso.date(),
  issued_l: z.number(),
  field_recorded_l: z.number(),
  estimated_l: z.number(),
  sensor_l: z.number().nullable(),
  // CONTRACT-PROPOSAL: type not given; proposed boolean (true = variance needs review).
  variance_flag: z.boolean(),
});
export type FuelReconRow = z.infer<typeof FuelReconRow>;

export const FuelMovementListParams = PageParams.extend({
  // CONTRACT-PROPOSAL: filters not listed; proposed tank + period.
  tank_id: Id.optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
});
export type FuelMovementListParams = z.infer<typeof FuelMovementListParams>;

export const FuelReconciliationParams = PeriodParams.extend(PageParams.shape);
export type FuelReconciliationParams = z.infer<typeof FuelReconciliationParams>;
