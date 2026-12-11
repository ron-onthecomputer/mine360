import { z } from "zod";
import { CASH_CATEGORIES } from "../budget";
import { CASH_CHARGE_KINDS, CASH_FULFILMENTS, CashActionRequest } from "../cash";
import { OperatingRules, UpdateRolePermissionsRequest } from "../people-settings";
import { CloseShiftRequest, CreateChecklistRequest, CreateInspectionRequest } from "../field-work";
import {
  CreateFuelRequestRequest,
  CreateShiftRequestRequest,
  FuelReceivedRequest,
  FuelRequestDecisionRequest,
  ShiftRequestDecisionRequest,
} from "../requests";
import { SHIFT_REQUEST_KINDS } from "../requests";
import { Currency, type Money } from "../common";
import { PhotoDataUrl } from "./field-reports";
import { formNumber, LocalDateTime } from "./shared";

const yesNo = (message: string) => z.enum(["yes", "no"], { error: message });

/* --------------------------------------- fuel (SCP-10) ------------------------------------- */

/** Supervisor asks for fuel; the Project Manager decides. Supervisors never issue fuel. */
export const FuelRequestForm = CreateFuelRequestRequest.extend({
  section_id: z.string().min(1, "Choose the section"),
  equipment_id: z.string().min(1, "Choose the machine"),
  deployment_id: z.string(),
  litres: formNumber("Enter the litres needed").pipe(z.number().positive("More than 0 L").max(2000, "At most 2000 L")),
  reason: z.string().trim().min(3, "Say why the fuel is needed").max(500, "Keep it under 500 characters"),
});
export type FuelRequestForm = z.input<typeof FuelRequestForm>;
export type FuelRequestFormValues = z.output<typeof FuelRequestForm>;

/** Supervisor confirms the litres that reached the machine. */
export const FuelReceivedForm = FuelReceivedRequest.extend({
  litres: formNumber("Enter the litres received").pipe(z.number().positive("More than 0 L")),
  received_at: LocalDateTime,
  not_after: LocalDateTime.optional(),
}).superRefine((v, ctx) => {
  if (v.not_after && v.received_at > v.not_after) {
    ctx.addIssue({ code: "custom", path: ["received_at"], message: "Cannot be in the future" });
  }
});
export type FuelReceivedForm = z.input<typeof FuelReceivedForm>;
export type FuelReceivedFormValues = z.output<typeof FuelReceivedForm>;

/** Approve or reject a fuel request; rejecting needs a reason. */
export const FuelRequestDecisionForm = FuelRequestDecisionRequest.extend({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(500, "Keep it under 500 characters"),
}).superRefine((v, ctx) => {
  if (v.decision === "reject" && v.note.length < 3) {
    ctx.addIssue({ code: "custom", path: ["note"], message: "Say why the request is rejected" });
  }
});
export type FuelRequestDecisionForm = z.infer<typeof FuelRequestDecisionForm>;

/* ----------------------------- shift requests (SCP-09) ------------------------------------- */

/** An optional money value: "" means the request has none. */
const OptionalAmount = z
  .string()
  .trim()
  .regex(/^(\d+(\.\d{1,2})?)?$/, "Enter the amount, e.g. 40.00")
  .refine((v) => v === "" || Number(v) > 0, "More than 0");

export function optionalMoney(amount: string, currency: Currency): Money | undefined {
  return amount === "" ? undefined : { amount, currency };
}

export const ShiftRequestForm = CreateShiftRequestRequest.omit({ estimated_value: true }).extend({
  estimated_amount: OptionalAmount,
  currency: Currency,
  section_id: z.string().min(1, "Choose the section"),
  kind: z.enum(SHIFT_REQUEST_KINDS, { error: "Choose what is needed" }),
  for_employee_id: z.string(),
  note: z.string().trim().min(3, "Say what is needed and how much").max(1000, "Keep it under 1000 characters"),
  photo: PhotoDataUrl.optional(),
  /** Supervisors request for a crew member; employees for themselves. */
  needs_employee: z.boolean(),
}).superRefine((v, ctx) => {
  if (v.needs_employee && !v.for_employee_id) {
    ctx.addIssue({ code: "custom", path: ["for_employee_id"], message: "Choose who it is for" });
  }
});
export type ShiftRequestForm = z.input<typeof ShiftRequestForm>;
export type ShiftRequestFormValues = z.output<typeof ShiftRequestForm>;

/** Supervisor passes a request to the Project Manager, adjusted if needed (ADD-11). */
export const EscalateRequestForm = z
  .object({
    adjust: z.boolean(),
    kind: z.enum(SHIFT_REQUEST_KINDS),
    note: z.string().trim().min(3, "Say what is needed and how much").max(1000, "Keep it under 1000 characters"),
    estimated_amount: OptionalAmount,
    currency: Currency,
    reason: z.string().trim().max(500, "Keep it under 500 characters"),
  })
  .superRefine((v, ctx) => {
    if (v.adjust && v.reason.length < 3) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Say why you changed the request" });
    }
  });
export type EscalateRequestForm = z.infer<typeof EscalateRequestForm>;

export const ShiftRequestDecisionForm = ShiftRequestDecisionRequest.extend({
  note: z.string().trim().max(500, "Keep it under 500 characters"),
}).superRefine((v, ctx) => {
  if (v.decision === "rejected" && v.note.length < 3) {
    ctx.addIssue({ code: "custom", path: ["note"], message: "Say why the request is rejected" });
  }
});
export type ShiftRequestDecisionForm = z.infer<typeof ShiftRequestDecisionForm>;

/* ---------------------------- pre-start inspection ----------------------------------------- */

/** Each item answered yes (OK) or no (defect); any defect needs a description. */
export const InspectionForm = CreateInspectionRequest.pick({ equipment_id: true, section_id: true })
  .extend({
    equipment_id: z.string().min(1, "Choose the machine"),
    section_id: z.string().min(1, "Choose the section"),
    items: z.record(z.string(), yesNo("Answer OK or defect")),
    defects_note: z.string().trim().max(1000, "Keep it under 1000 characters"),
    item_keys: z.array(z.string()),
  })
  .superRefine((v, ctx) => {
    for (const key of v.item_keys) {
      if (!v.items[key]) ctx.addIssue({ code: "custom", path: ["items", key], message: "Answer OK or defect" });
    }
    if (Object.values(v.items).includes("no") && v.defects_note.length < 3) {
      ctx.addIssue({ code: "custom", path: ["defects_note"], message: "Describe the defects" });
    }
  });
export type InspectionForm = z.infer<typeof InspectionForm>;

/* --------------------------- employee checklists (SCP-12) ---------------------------------- */

export const StartChecklistForm = CreateChecklistRequest.pick({ shift_id: true })
  .extend({
    items: z.record(z.string(), yesNo("Answer yes or no")),
    item_keys: z.array(z.string()),
    ppe_ok: yesNo("Say if your PPE is available"),
    ppe_missing: z.string().trim().max(300, "Keep it under 300 characters"),
  })
  .superRefine((v, ctx) => {
    for (const key of v.item_keys) {
      if (!v.items[key]) ctx.addIssue({ code: "custom", path: ["items", key], message: "Answer yes or no" });
    }
    if (v.ppe_ok === "no" && v.ppe_missing.length < 2) {
      ctx.addIssue({ code: "custom", path: ["ppe_missing"], message: "Say what PPE is missing" });
    }
  });
export type StartChecklistForm = z.infer<typeof StartChecklistForm>;

export const EndChecklistForm = CreateChecklistRequest.pick({ shift_id: true })
  .extend({
    items: z.record(z.string(), yesNo("Answer yes or no")),
    item_keys: z.array(z.string()),
    handover_to_name: z.string().trim().min(2, "Name who you handed over to").max(120, "Keep it under 120 characters"),
    note: z.string().trim().max(500, "Keep it under 500 characters"),
  })
  .superRefine((v, ctx) => {
    for (const key of v.item_keys) {
      if (!v.items[key]) ctx.addIssue({ code: "custom", path: ["items", key], message: "Answer yes or no" });
    }
  });
export type EndChecklistForm = z.infer<typeof EndChecklistForm>;

/* --------------------------------- close shift (SCP-11) ------------------------------------ */

export const CloseShiftForm = CloseShiftRequest.pick({ section_id: true }).extend({
  section_id: z.string().min(1, "Choose the section"),
  handover_note: z.string().trim().min(5, "Write the handover for the next shift").max(2000, "Keep it under 2000 characters"),
  handover_to_name: z.string().trim().max(120, "Keep it under 120 characters"),
  /** ADD-20: who takes over and accepts ("" = the next supervisor of the section or the PM). */
  handover_to_id: z.string(),
  /** #40: when the section's shift actually ended (Harare local), not after now. */
  ended_at: LocalDateTime,
  /** #40: the recorded start (Harare local), when there is one: the end cannot be before it. */
  not_before: LocalDateTime.optional(),
}).superRefine((v, ctx) => {
  if (v.not_before && v.ended_at < v.not_before) ctx.addIssue({ code: "custom", path: ["ended_at"], message: "Cannot end before the shift started" });
});
export type CloseShiftForm = z.infer<typeof CloseShiftForm>;

/** #40: the section's shift actually started (Harare local). */
export const StartShiftForm = z.object({ started_at: LocalDateTime });
export type StartShiftForm = z.infer<typeof StartShiftForm>;

const optionalLocal = z.union([z.literal(""), LocalDateTime]).optional();

/**
 * #41: a task for one worker ("" = the whole crew). ADD-75: optionally where, on which machine and
 * from when to when (both times or neither; the server refuses overlapping tasks for one worker).
 */
export const CrewTaskForm = z
  .object({
    employee_id: z.string(),
    title: z.string().trim().min(3, "Say what needs doing").max(200, "Keep it under 200 characters"),
    location: z.string().trim().max(120, "Keep it under 120 characters").optional(),
    equipment_id: z.string().optional(),
    starts_at: optionalLocal,
    ends_at: optionalLocal,
  })
  .superRefine((v, ctx) => {
    if (!!v.starts_at !== !!v.ends_at) ctx.addIssue({ code: "custom", path: [v.starts_at ? "ends_at" : "starts_at"], message: "Give both the start and the finish, or neither" });
    if (v.starts_at && v.ends_at && v.ends_at <= v.starts_at) ctx.addIssue({ code: "custom", path: ["ends_at"], message: "Must be after the start" });
  });
export type CrewTaskForm = z.infer<typeof CrewTaskForm>;

/** #24: a machine, a job, or both, for one worker. */
export const CrewAssignForm = z
  .object({ equipment_id: z.string(), task: z.string().trim().max(120, "Keep it under 120 characters") })
  .refine((v) => v.equipment_id !== "" || v.task !== "", { path: ["task"], message: "Give a machine or a job" });
export type CrewAssignForm = z.infer<typeof CrewAssignForm>;

/* ---------------------------------- cash decisions (INV-17) -------------------------------- */

/** Approve / reject (PM, boss) or release (cashier) a cash request; rejecting needs a reason. */
export const CashDecisionForm = CashActionRequest.pick({ note: true })
  .extend({
    action: z.enum(["approve", "reject", "release", "acknowledge-shortfall"]),
    note: z.string().trim().max(500, "Keep it under 500 characters"),
    // ADD-64: paying a direct purchase records the payment reference.
    reference: z.string().trim().max(120, "Keep it under 120 characters").optional(),
    direct: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.action === "release" && v.direct && !v.reference) {
      ctx.addIssue({ code: "custom", path: ["reference"], message: "Enter the payment reference" });
    }
    if (v.action === "reject" && v.note.length < 3) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "Say why the request is rejected" });
    }
    if (v.action === "acknowledge-shortfall" && v.note.length < 3) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "Say why the money is short" });
    }
  });
export type CashDecisionForm = z.infer<typeof CashDecisionForm>;

/** Verify a receipt: the reviewer opened it and compared it with the request (ADD-06). */
export const ReceiptReviewForm = z.object({
  compared: z.boolean().refine((v) => v, "Open the receipt and confirm you compared it"),
  note: z.string().trim().max(500, "Keep it under 500 characters"),
});
export type ReceiptReviewForm = z.infer<typeof ReceiptReviewForm>;

/** Cash handed back to the cashier (INV-17). */
export const ReturnBalanceForm = z.object({
  amount: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, "Enter the amount, e.g. 20.00")
    .refine((v) => Number(v) > 0, "More than 0"),
  note: z.string().trim().max(500, "Keep it under 500 characters"),
});
export type ReturnBalanceForm = z.infer<typeof ReturnBalanceForm>;

/* ---------------------------------- settings (CQ-43) --------------------------------------- */

/** Operating rules form (Project Manager). The server stays the authority. */
export const OperatingRulesForm = OperatingRules.extend({
  default_departure_alert_after_min: formNumber("Enter minutes").pipe(z.number().int("Whole minutes").min(0, "At least 0").max(240, "At most 240 min")),
  default_low_fuel_warning_margin_l: formNumber("Enter litres").pipe(z.number().min(0, "At least 0").max(500, "At most 500 L")),
  pause_delay_after_min: formNumber("Enter minutes").pipe(z.number().int("Whole minutes").min(5, "At least 5 min").max(480, "At most 480 min")),
  slow_cycle_threshold_pct: formNumber("Enter a percentage").pipe(z.number().int("Whole percent").min(5, "At least 5 %").max(300, "At most 300 %")),
  pm_may_record_fuel_issue: z.boolean(),
  // E6: empty = no baseline.
  baseline_t_per_l: z
    .number({ error: "Enter tonnes per litre" })
    .refine((n) => Number.isFinite(n), "Enter tonnes per litre")
    .refine((n) => n > 0, "More than 0")
    .refine((n) => n <= 100, "At most 100 t/L")
    .nullable(),
});
export type OperatingRulesForm = z.input<typeof OperatingRulesForm>;
export type OperatingRulesFormValues = z.output<typeof OperatingRulesForm>;

/** One role's permissions (Project Manager). */
export const RolePermissionsForm = UpdateRolePermissionsRequest.pick({ permissions: true });
export type RolePermissionsForm = z.infer<typeof RolePermissionsForm>;

const moneyText = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, "Enter the amount, e.g. 45.00")
  .refine((v) => Number(v) > 0, "More than 0");

/** One item on a cash request (ADD-62). */
const optionalQuantity = z
  .string()
  .trim()
  .regex(/^(\d+(\.\d{1,3})?)?$/, "A number, e.g. 10")
  .refine((v) => v === "" || Number(v) > 0, "More than 0")
  .optional();

export const CashLineForm = z.object({
  description: z.string().trim().min(1, "Say what the item is").max(200, "Keep it under 200 characters"),
  amount: moneyText,
  // ADD-65: goods carry a quantity, so deliveries can be partial (empty for services).
  quantity: optionalQuantity,
  unit: z.string().trim().max(20, "Keep it short, e.g. pcs, L, bags").optional(),
});
/** One known charge on a cash request: transport, delivery, fees or other (ADD-62). */
export const CashChargeForm = z.object({
  kind: z.enum(CASH_CHARGE_KINDS, { error: "Choose the charge" }),
  description: z.string().trim().max(200, "Keep it under 200 characters").optional(),
  amount: moneyText,
});

/**
 * A cash request for a section (INV-17: request, approval, release stay apart). ADD-62: its items
 * and every known charge; the total is their sum and is what the approval rule assesses.
 */
export const CashRequestForm = z.object({
  section_id: z.string().min(1, "Choose the section"),
  // ADD-39: the budget category decides whether it is approved at once (within budget) or waits for the Boss.
  category: z.enum(CASH_CATEGORIES, { error: "Choose what the cash is for" }),
  purpose: z.string().trim().min(3, "Say what the cash is for").max(300, "Keep it under 300 characters"),
  supplier: z.string().trim().max(120, "Keep it under 120 characters").optional(),
  currency: Currency,
  lines: z.array(CashLineForm).min(1, "Add at least one item"),
  charges: z.array(CashChargeForm),
  // ADD-64: cash handed to a person, or paid to the supplier (needs the supplier's name).
  fulfilment: z.enum(CASH_FULFILMENTS),
}).superRefine((v, ctx) => {
  if (v.fulfilment === "direct_purchase" && !v.supplier?.trim()) {
    ctx.addIssue({ code: "custom", path: ["supplier"], message: "Name the supplier to be paid" });
  }
});
export type CashRequestForm = z.infer<typeof CashRequestForm>;

/** ADD-63: a change to a request before release. The reason is required; the change needs fresh approval. */
export const ReviseCashRequestForm = z.object({
  purpose: z.string().trim().min(3, "Say what the cash is for").max(300, "Keep it under 300 characters"),
  supplier: z.string().trim().max(120, "Keep it under 120 characters").optional(),
  lines: z.array(CashLineForm).min(1, "Add at least one item"),
  charges: z.array(CashChargeForm),
  reason: z.string().trim().min(3, "Say why the request changes").max(300, "Keep it under 300 characters"),
});
export type ReviseCashRequestForm = z.infer<typeof ReviseCashRequestForm>;

/** ADD-62a: the day's ZWG per USD rate from the RBZ daily sheet. */
export const ExchangeRateForm = z.object({
  date: z.iso.date({ error: "Choose the day" }),
  zwg_per_usd: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,6})?$/, "Enter the rate, e.g. 26.5594")
    .refine((v) => Number(v) > 0, "More than 0"),
  source: z.string().trim().min(3, "Say where the rate comes from").max(200, "Keep it under 200 characters"),
});
export type ExchangeRateForm = z.infer<typeof ExchangeRateForm>;

/** ADD-65: what arrived on site now, per item (empty = nothing of that item). */
export const RecordDeliveryForm = z
  .object({ lines: z.array(z.object({ line_index: z.number().int(), quantity: optionalQuantity })), note: z.string().trim().max(300).optional() })
  .refine((v) => v.lines.some((l) => l.quantity && Number(l.quantity) > 0), { path: ["lines"], message: "Enter what arrived for at least one item" });
export type RecordDeliveryForm = z.infer<typeof RecordDeliveryForm>;

const count = z.string().trim().regex(/^\d+(\.\d{1,3})?$/, "A number, 0 or more");

/** ADD-65: the Site manager's check of one delivery: accepted and damaged per item; the rest is short. */
export const ReceiveDeliveryForm = z.object({
  lines: z.array(z.object({ line_index: z.number().int(), delivered: z.number(), accepted: count, damaged: count })),
  note: z.string().trim().max(300).optional(),
}).superRefine((v, ctx) => {
  v.lines.forEach((l, i) => {
    if (Number(l.accepted) + Number(l.damaged) > l.delivered) {
      ctx.addIssue({ code: "custom", path: ["lines", i, "accepted"], message: `At most ${l.delivered} were delivered` });
    }
  });
  const problem = v.lines.some((l) => Number(l.accepted) + Number(l.damaged) < l.delivered || Number(l.damaged) > 0);
  if (problem && !v.note?.trim()) ctx.addIssue({ code: "custom", path: ["note"], message: "Say what is damaged or missing" });
});
export type ReceiveDeliveryForm = z.infer<typeof ReceiveDeliveryForm>;

const amountText = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, message)
    .refine((v) => Number(v) > 0, "More than 0");

/** ADD-29: a day's cost. Hire names the machine or the supplier. */
export const CostEntryForm = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date"),
    category: z.enum(["hire", "running", "fuel", "wages", "other"]),
    description: z.string().trim().min(3, "Say what it was").max(300, "Keep it under 300 characters"),
    amount: amountText("Enter the amount, e.g. 150.00"),
    currency: Currency,
    equipment_id: z.string(),
    supplier: z.string().trim().max(120, "Keep it under 120 characters"),
    rate_basis: z.enum(["", "day", "hour"]),
    quantity: z.string().trim().regex(/^(\d+(\.\d+)?)?$/, "Enter a number"),
    invoice_ref: z.string().trim().max(60, "Keep it under 60 characters"),
  })
  .superRefine((v, ctx) => {
    if (v.category === "hire" && !v.equipment_id && !v.supplier) {
      ctx.addIssue({ code: "custom", path: ["equipment_id"], message: "Choose the machine or name the supplier" });
    }
  });
export type CostEntryForm = z.infer<typeof CostEntryForm>;

/** ADD-30: gold sold, entered by management (the camera never counts gold, INV-16). */
export const GoldSaleForm = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date"),
  grams: z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter the grams, e.g. 30").refine((v) => Number(v) > 0, "More than 0"),
  price_per_g: amountText("Enter the price per gram, e.g. 78.00"),
  currency: Currency,
  buyer: z.string().trim().max(120, "Keep it under 120 characters"),
  reference: z.string().trim().max(60, "Keep it under 60 characters"),
});
export type GoldSaleForm = z.infer<typeof GoldSaleForm>;

/* ------------------------------ the Boss's decisions (ADD-59) ------------------------------ */

/**
 * The Executive portal's decision on a budget line, cash over budget or fuel beyond the plan:
 * approving takes an optional note, rejecting needs a reason (the history keeps who and why, INV-21).
 */
export const BossDecisionForm = z
  .object({ decision: z.enum(["approve", "reject"]), note: z.string().trim().max(500, "Keep it under 500 characters") })
  .superRefine((v, ctx) => {
    if (v.decision === "reject" && v.note.length < 3) ctx.addIssue({ code: "custom", path: ["note"], message: "Say why it is rejected" });
  });
export type BossDecisionForm = z.infer<typeof BossDecisionForm>;
