import { z } from "zod";
import { Id, IsoDateTime, PageParams, PeriodParams } from "./common";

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
