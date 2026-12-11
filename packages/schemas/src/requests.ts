import { z } from "zod";
import { DecimalString, Id, IsoDateTime, Money, PageParams } from "./common";
import { EquipmentRef } from "./deployments";
import { PersonRef } from "./attendance";
import { FuelPlanCheck } from "./planning";

/* ------------------------------------------------------------------------------------------ */
/* Fuel requests (SCP-10)                                                                      */
/* ------------------------------------------------------------------------------------------ */

/*
 * CONTRACT-PROPOSAL (CQ-32): supervisors never issue fuel. They request it, the Project Manager
 * approves or rejects, the Fuel Controller (or PM) records the issue in the ledger
 * (POST /fuel/movements), and the supervisor confirms the litres received and how long they
 * should last. A request is never a ledger line (INV-18).
 */
export const FuelMoneyCheck = z.object({
  usd_per_l: DecimalString.nullable(),
  value: Money.nullable(),
  basis: z.array(z.string()),
  required: z.number().int().min(1).max(2),
  limit_usd: Money,
  approvals: z.array(z.object({ by_name: z.string(), at: IsoDateTime })),
});
export type FuelMoneyCheck = z.infer<typeof FuelMoneyCheck>;

export const FUEL_REQUEST_STATES = ["requested", "approved", "rejected", "received"] as const;
export const FuelRequestState = z.enum(FUEL_REQUEST_STATES);
export type FuelRequestState = z.infer<typeof FuelRequestState>;

export const FuelRequest = z.object({
  id: Id,
  section_id: Id,
  equipment: EquipmentRef,
  deployment_id: Id.nullish(),
  litres_requested: z.number().positive(),
  reason: z.string(),
  /** The supervisor is reporting low fuel (raised as a warning alert). */
  low_fuel: z.boolean(),
  state: FuelRequestState,
  requested_by_name: z.string(),
  requested_at: IsoDateTime,
  decided_by_name: z.string().nullish(),
  decided_at: IsoDateTime.nullish(),
  decision_note: z.string().nullish(),
  received: z
    .object({
      litres: z.number().positive(),
      received_at: IsoDateTime,
      confirmed_by_name: z.string(),
      /** Server estimate of when this fuel runs down to the low-fuel threshold (SCP-10). */
      lasts_until_at: IsoDateTime.nullable(),
      lasts_assumptions: z.array(z.string()),
    })
    .nullish(),
  // CONTRACT-PROPOSAL (CQ-68): ADD-58 the check against the machine's fuel plan for the day. Within
  // it the System approves at once; beyond it the Boss decides.
  plan_check: FuelPlanCheck.nullish(),
  // CONTRACT-PROPOSAL (CQ-84): additions.md §L beyond the plan, its USD value at the oldest litres'
  // prices and the approval limits (two executives above the limit, or with no complete price).
  money_check: FuelMoneyCheck.nullish(),
});
export type FuelRequest = z.infer<typeof FuelRequest>;

export const CreateFuelRequestRequest = z.object({
  section_id: Id,
  equipment_id: Id,
  deployment_id: Id.optional(),
  litres: z.number().positive(),
  reason: z.string().trim().min(1),
  low_fuel: z.boolean(),
});
export type CreateFuelRequestRequest = z.infer<typeof CreateFuelRequestRequest>;

/** POST /fuel-requests/{id}/{approve|reject}; a rejection needs a note. */
export const FuelRequestDecisionRequest = z.object({ note: z.string().optional() });
export type FuelRequestDecisionRequest = z.infer<typeof FuelRequestDecisionRequest>;
export type FuelRequestAction = "approve" | "reject";

/** POST /fuel-requests/{id}/received */
export const FuelReceivedRequest = z.object({
  litres: z.number().positive(),
  received_at: IsoDateTime,
});
export type FuelReceivedRequest = z.infer<typeof FuelReceivedRequest>;

export const FuelRequestListParams = PageParams.extend({
  section_id: Id.optional(),
  state: FuelRequestState.optional(),
});
export type FuelRequestListParams = z.infer<typeof FuelRequestListParams>;

/* ------------------------------------------------------------------------------------------ */
/* Shift requests: food, PPE, tools, equipment, assistance (SCP-09)                            */
/* ------------------------------------------------------------------------------------------ */

/*
 * CONTRACT-PROPOSAL (CQ-33, CQ-48): employees request for themselves; supervisors request for
 * their crew. A supervisor escalates an employee's request to the Project Manager (they may adjust
 * it first, keeping the original) or rejects it with a reason; only management approves. Nobody
 * decides their own request (as INV-21). ADD-11 in addons.md.
 */
export const SHIFT_REQUEST_KINDS = ["food", "ppe", "tools", "equipment", "assistance", "other"] as const;
export const ShiftRequestKind = z.enum(SHIFT_REQUEST_KINDS);
export type ShiftRequestKind = z.infer<typeof ShiftRequestKind>;

export const SHIFT_REQUEST_STATES = ["open", "escalated", "approved", "rejected", "fulfilled"] as const;
export const ShiftRequestState = z.enum(SHIFT_REQUEST_STATES);
export type ShiftRequestState = z.infer<typeof ShiftRequestState>;

/** The part of a request the supervisor may adjust. */
export const RequestContent = z.object({
  kind: ShiftRequestKind,
  note: z.string(),
  estimated_value: Money.nullable(),
});
export type RequestContent = z.infer<typeof RequestContent>;

export const ShiftRequest = z.object({
  id: Id,
  section_id: Id,
  shift_id: Id.nullish(),
  kind: ShiftRequestKind,
  for_employee: PersonRef.nullish(),
  note: z.string(),
  has_photo: z.boolean(),
  // CONTRACT-PROPOSAL (CQ-48): evidence behind a signed, expiring link (ADD-05).
  photo_url: z.string().nullish(),
  /** What it should cost, when money is involved. */
  estimated_value: Money.nullish(),
  /** What was first asked, when the supervisor adjusted it. */
  original: RequestContent.nullish(),
  adjusted_by_name: z.string().nullish(),
  adjusted_at: IsoDateTime.nullish(),
  adjustment_reason: z.string().nullish(),
  escalated_by_name: z.string().nullish(),
  escalated_at: IsoDateTime.nullish(),
  /** Where it was rejected. */
  rejected_stage: z.enum(["supervisor", "management"]).nullish(),
  /** The cash request created when management approved a request with a value. */
  cash_request_id: Id.nullish(),
  state: ShiftRequestState,
  requested_by_name: z.string(),
  requested_at: IsoDateTime,
  /** True when the caller made this request (they may not decide it). */
  mine: z.boolean(),
  decided_by_name: z.string().nullish(),
  decided_at: IsoDateTime.nullish(),
  decision_note: z.string().nullish(),
});
export type ShiftRequest = z.infer<typeof ShiftRequest>;

export const CreateShiftRequestRequest = z.object({
  section_id: Id,
  kind: ShiftRequestKind,
  /** Omitted by employees (the server uses the caller). */
  for_employee_id: Id.optional(),
  note: z.string().trim().min(1),
  /** JPEG data URL, compressed on the phone (as problem reports). */
  photo: z.string().optional(),
  estimated_value: Money.optional(),
});
export type CreateShiftRequestRequest = z.infer<typeof CreateShiftRequestRequest>;

/** POST /shift-requests/{id}/escalate; changing the request needs a reason. */
export const EscalateShiftRequestRequest = z.object({
  changes: z.object({ kind: ShiftRequestKind, note: z.string().trim().min(1), estimated_value: Money.optional() }).optional(),
  reason: z.string().optional(),
});
export type EscalateShiftRequestRequest = z.infer<typeof EscalateShiftRequestRequest>;

export const ShiftRequestDecisionRequest = z.object({
  decision: z.enum(["approved", "rejected", "fulfilled"]),
  note: z.string().optional(),
});
export type ShiftRequestDecisionRequest = z.infer<typeof ShiftRequestDecisionRequest>;

export const ShiftRequestListParams = PageParams.extend({
  section_id: Id.optional(),
  state: ShiftRequestState.optional(),
});
export type ShiftRequestListParams = z.infer<typeof ShiftRequestListParams>;
