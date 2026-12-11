import { z } from "zod";
import { BudgetCategory, CashBudgetCheck } from "./budget";
import { DecimalString, Id, IsoDate, IsoDateTime, Money, PageParams } from "./common";

export const CASH_REQUEST_STATES = [
  "requested",
  "approved",
  "rejected",
  "released",
  "partially_accounted",
  "accounted",
  "closed",
] as const;
export const CashRequestState = z.enum(CASH_REQUEST_STATES);
export type CashRequestState = z.infer<typeof CashRequestState>;

/** One field changed by a revision (ADD-63, ADD-67): the old and the new value as text. */
export const CashFieldChange = z.object({ field: z.string(), old: z.string().nullable(), new: z.string().nullable() });
export type CashFieldChange = z.infer<typeof CashFieldChange>;

/**
 * Append-only (INV-17). The request's Activity History (ADD-67): who, what, when, with the version
 * it applies to and, for a revision, the old and new values.
 */
export const CashEvent = z.object({
  id: Id,
  kind: z.string(),
  amount: Money.nullish(),
  actor_name: z.string(),
  occurred_at: IsoDateTime,
  note: z.string().nullish(),
  // CONTRACT-PROPOSAL (CQ-72): the version an approval or revision applies to, and what changed.
  version: z.number().int().positive().nullish(),
  changes: z.array(CashFieldChange).nullish(),
});
export type CashEvent = z.infer<typeof CashEvent>;

export const RECEIPT_STATUSES = ["submitted", "verified", "rejected"] as const;
export const ReceiptStatus = z.enum(RECEIPT_STATUSES);
export type ReceiptStatus = z.infer<typeof ReceiptStatus>;

export const Receipt = z.object({
  id: Id,
  amount: Money,
  file_url: z.string(),
  status: ReceiptStatus,
  verified_by_name: z.string().nullish(),
  // CONTRACT-PROPOSAL (CQ-59): a receipt or a supplier's invoice (ADD-28).
  kind: z.enum(["receipt", "invoice"]).nullish(),
});
export type Receipt = z.infer<typeof Receipt>;

// CONTRACT-PROPOSAL (CQ-72): ADD-62 a request lists its items and every known charge; the total is
// their sum and is what the approval rule assesses.
export const CashLine = z.object({
  description: z.string().trim().min(1),
  amount: Money,
  // CONTRACT-PROPOSAL (CQ-73): ADD-65 goods carry a quantity, so deliveries can be partial.
  quantity: z.number().positive().nullish(),
  unit: z.string().trim().min(1).nullish(),
});
export type CashLine = z.infer<typeof CashLine>;

export const CASH_CHARGE_KINDS = ["transport", "delivery", "fees", "other"] as const;
export const CashChargeKind = z.enum(CASH_CHARGE_KINDS);
export type CashChargeKind = z.infer<typeof CashChargeKind>;
export const CashCharge = z.object({ kind: CashChargeKind, description: z.string().nullish(), amount: Money });
export type CashCharge = z.infer<typeof CashCharge>;

/** One executive's approval of one version of the request (ADD-60, ADD-61). */
export const CashApproval = z.object({ by_id: Id, by_name: z.string(), at: IsoDateTime, version: z.number().int().positive() });
export type CashApproval = z.infer<typeof CashApproval>;

/** The ZWG rate used to assess a request in USD (ADD-62a). */
export const ExchangeRateUsed = z.object({ zwg_per_usd: DecimalString, date: IsoDate, source: z.string() });
export type ExchangeRateUsed = z.infer<typeof ExchangeRateUsed>;

/** Another request counted with this one because together they are one purchase (ADD-62: 48 hours). */
export const CombinedRequest = z.object({ id: Id, purpose: z.string(), amount: Money, requested_at: IsoDateTime });
export type CombinedRequest = z.infer<typeof CombinedRequest>;

/**
 * ADD-60: who must approve. Within an approved budget line nobody does (required 0, the System
 * approves). Otherwise the full total in USD (with requests counted as one purchase) decides: up to
 * the limit one executive, above it two different executives. A request that cannot be assessed (a
 * ZWG amount with no recent rate) says why in blocked_reason and cannot be approved.
 */
export const CashApprovalStatus = z.object({
  required: z.number().int().min(0).max(2),
  reason: z.enum(["within_budget", "unplanned", "over_budget"]),
  limit_usd: Money,
  total_usd: Money.nullable(),
  combined_total_usd: Money.nullable(),
  combined_with: z.array(CombinedRequest),
  rate: ExchangeRateUsed.nullable(),
  /** Approvals of the current version, first first. */
  approvals: z.array(CashApproval),
  blocked_reason: z.string().nullable(),
});
export type CashApprovalStatus = z.infer<typeof CashApprovalStatus>;

// CONTRACT-PROPOSAL (CQ-73): ADD-64 money handed to a person (cash release) or paid to the supplier
// (direct purchase, with a payment reference and the supplier's invoice). Same request, same approvals.
export const CASH_FULFILMENTS = ["cash_release", "direct_purchase"] as const;
export const CashFulfilment = z.enum(CASH_FULFILMENTS);
export type CashFulfilment = z.infer<typeof CashFulfilment>;

/** What one delivery or receipt covers of one item (ADD-65). */
export const DeliveryLine = z.object({ line_index: z.number().int().nonnegative(), quantity: z.number().positive() });
export type DeliveryLine = z.infer<typeof DeliveryLine>;

/** The Site manager's check of a delivery: accepted, damaged, and short (not there) per item. */
export const ReceivedLine = z.object({
  line_index: z.number().int().nonnegative(),
  accepted: z.number().nonnegative(),
  damaged: z.number().nonnegative(),
  short: z.number().nonnegative(),
});
export type ReceivedLine = z.infer<typeof ReceivedLine>;

/**
 * ADD-65: "Delivered on site" (who, when, quantities) and "Received" (who, when, accepted, damaged,
 * short) are separate steps by different people. A delivery may be partial.
 */
export const CashDelivery = z.object({
  id: Id,
  delivered_by_name: z.string(),
  delivered_at: IsoDateTime,
  note: z.string().nullable(),
  lines: z.array(DeliveryLine),
  received: z
    .object({ received_by_name: z.string(), received_at: IsoDateTime, note: z.string().nullable(), lines: z.array(ReceivedLine) })
    .nullable(),
});
export type CashDelivery = z.infer<typeof CashDelivery>;

/**
 * Where the goods are: not applicable (no quantities), awaiting delivery, awaiting receipt (a
 * delivery not yet checked), partly received (checked, but items still missing), received (every
 * item accepted in full). Approval or payment never marks goods received.
 */
// CONTRACT-PROPOSAL (CQ-82): additions.md §L "closed_short" = everything received, or closed by an
// executive's approval of the Site manager's proposal.
export const DELIVERY_STATUSES = ["not_applicable", "awaiting_delivery", "awaiting_receipt", "partly_received", "received", "closed_short"] as const;
export const DeliveryStatus = z.enum(DELIVERY_STATUSES);
export type DeliveryStatus = z.infer<typeof DeliveryStatus>;

/**
 * CONTRACT-PROPOSAL (CQ-82): additions.md §L a change after release, linked to the request. The released
 * money stays; the extra (and the new total) is approved at the level of the new total before the
 * cashier releases it. Within what remains of the request's own budget line the System approves.
 */
export const CashAmendment = z.object({
  id: Id,
  version: z.number().int().positive(),
  extra: Money,
  new_total: Money,
  reason: z.string(),
  lines: z.array(CashLine).nullable(),
  charges: z.array(CashCharge).nullable(),
  requested_by_name: z.string(),
  requested_at: IsoDateTime,
  status: z.enum(["requested", "approved", "rejected", "released"]),
  approvals_required: z.number().int().min(0).max(2),
  approvals: z.array(z.object({ by_name: z.string(), at: IsoDateTime })),
  total_usd: Money.nullable(),
  within_budget: z.boolean(),
  decided_by_name: z.string().nullable(),
  decided_at: IsoDateTime.nullable(),
  decision_note: z.string().nullable(),
});
export type CashAmendment = z.infer<typeof CashAmendment>;

export const ClosureLine = z.object({ line_index: z.number().int().nonnegative(), quantity: z.number().positive() });
export type ClosureLine = z.infer<typeof ClosureLine>;

/** CONTRACT-PROPOSAL (CQ-82): the Site manager proposes closing what will never arrive; an executive decides. */
export const CashClosure = z.object({
  id: Id,
  lines: z.array(ClosureLine),
  reason: z.string(),
  value: Money.nullable(),
  proposed_by_name: z.string(),
  proposed_at: IsoDateTime,
  status: z.enum(["proposed", "approved", "rejected"]),
  decided_by_name: z.string().nullable(),
  decided_at: IsoDateTime.nullable(),
  decision_note: z.string().nullable(),
});
export type CashClosure = z.infer<typeof CashClosure>;

export const OBLIGATION_KINDS = ["replacement", "refund", "credit"] as const;
export const ObligationKind = z.enum(OBLIGATION_KINDS);
export type ObligationKind = z.infer<typeof ObligationKind>;

/** CONTRACT-PROPOSAL (CQ-82): what a supplier still owes. Open until settled, or waived by an executive. */
export const SupplierObligation = z.object({
  id: Id,
  cash_request_id: Id,
  purpose: z.string(),
  supplier: z.string().nullable(),
  kind: ObligationKind,
  line_index: z.number().int().nonnegative().nullable(),
  item: z.string().nullable(),
  quantity: z.number().positive().nullable(),
  amount: Money.nullable(),
  reason: z.string(),
  status: z.enum(["open", "settled", "waived"]),
  raised_by_name: z.string(),
  raised_at: IsoDateTime,
  settlement: z.enum(["replaced", "refunded", "credited", "waived"]).nullable(),
  settled_by_name: z.string().nullable(),
  settled_at: IsoDateTime.nullable(),
  settlement_note: z.string().nullable(),
  settlement_reference: z.string().nullable(),
  into_site_cash: z.boolean(),
});
export type SupplierObligation = z.infer<typeof SupplierObligation>;

/** Request, approval, release, receipts, verification and returned balance stay distinct (INV-17). */
export const CashRequest = z.object({
  id: Id,
  section_id: Id,
  requested_by_name: z.string(),
  purpose: z.string(),
  amount: Money,
  state: CashRequestState,
  released: Money,
  verified: Money,
  returned: Money,
  /** Always shown; highlighted when > 0. */
  unexplained: Money,
  events: z.array(CashEvent),
  receipts: z.array(Receipt),
  // CONTRACT-PROPOSAL (CQ-67): ADD-39 the budget category and the budget check made when it was
  // requested (null for requests made before budgets, ADD-38).
  category: BudgetCategory.nullish(),
  budget_check: CashBudgetCheck.nullish(),
  // CONTRACT-PROPOSAL (CQ-72): ADD-60–63 the supplier, items and charges, the version (a material
  // change makes a new one) and who must approve it.
  supplier: z.string().nullish(),
  lines: z.array(CashLine).nullish(),
  charges: z.array(CashCharge).nullish(),
  version: z.number().int().positive().nullish(),
  approval: CashApprovalStatus.nullish(),
  // CONTRACT-PROPOSAL (CQ-73): ADD-64/65 how the money goes out and where the goods are.
  fulfilment: CashFulfilment.nullish(),
  payment_reference: z.string().nullish(),
  deliveries: z.array(CashDelivery).nullish(),
  delivery_status: DeliveryStatus.nullish(),
  // CONTRACT-PROPOSAL (CQ-82): additions.md §L changes after release, closures and what suppliers owe.
  amendments: z.array(CashAmendment).nullish(),
  closures: z.array(CashClosure).nullish(),
  obligations: z.array(SupplierObligation).nullish(),
});
export type CashRequest = z.infer<typeof CashRequest>;

// CONTRACT-PROPOSAL: POST /cash-requests body not spelled out. Proposed below; response = CashRequest.
// CONTRACT-PROPOSAL (CQ-67): ADD-39 every request names a budget category. Within the remaining
// approved budget it is approved at once by the System; otherwise it waits for the Boss.
// CONTRACT-PROPOSAL (CQ-72): ADD-62 optional supplier, items and charges. When items or charges are
// given, amount must be their sum (VALIDATION_ERROR on amount.amount otherwise).
export const CreateCashRequestRequest = z.object({
  section_id: Id,
  purpose: z.string().trim().min(1),
  amount: Money,
  category: BudgetCategory,
  supplier: z.string().trim().min(1).optional(),
  lines: z.array(CashLine).optional(),
  charges: z.array(CashCharge).optional(),
  // CONTRACT-PROPOSAL (CQ-73): ADD-64 a direct purchase needs a supplier.
  fulfilment: CashFulfilment.optional(),
});
export type CreateCashRequestRequest = z.infer<typeof CreateCashRequestRequest>;

/**
 * POST /cash-requests/{id}/revise (cash.request; the requester or a Site manager), before release.
 * A change to the amount, items, charges, supplier or purpose makes a new version that needs fresh
 * approval; earlier versions and approvals stay in the history (ADD-63). Response = CashRequest.
 */
// CONTRACT-PROPOSAL (CQ-72)
export const ReviseCashRequestRequest = z.object({
  reason: z.string().trim().min(1),
  purpose: z.string().trim().min(1).optional(),
  amount: Money.optional(),
  supplier: z.string().trim().min(1).optional(),
  lines: z.array(CashLine).optional(),
  charges: z.array(CashCharge).optional(),
});
export type ReviseCashRequestRequest = z.infer<typeof ReviseCashRequestRequest>;

/** A ZWG per USD rate for a day, from the RBZ daily sheet (ADD-62a). */
// CONTRACT-PROPOSAL (CQ-72): GET /exchange-rates (cash.view), POST /exchange-rates (cash.release or budget.approve).
export const ExchangeRate = z.object({
  id: Id,
  date: IsoDate,
  zwg_per_usd: DecimalString,
  source: z.string(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type ExchangeRate = z.infer<typeof ExchangeRate>;
export const CreateExchangeRateRequest = z.object({
  date: IsoDate,
  zwg_per_usd: DecimalString.refine((v) => Number(v) > 0, "More than 0"),
  source: z.string().trim().min(1),
});
export type CreateExchangeRateRequest = z.infer<typeof CreateExchangeRateRequest>;

/** POST /cash-requests/{id}/deliveries (delivery.record): goods delivered on site. Response = CashRequest. */
// CONTRACT-PROPOSAL (CQ-73)
export const RecordDeliveryRequest = z.object({ lines: z.array(DeliveryLine).min(1), note: z.string().trim().optional() });
export type RecordDeliveryRequest = z.infer<typeof RecordDeliveryRequest>;

/**
 * POST /cash-requests/{id}/deliveries/{delivery_id}/receive (delivery.receive): the Site manager's
 * check; not by whoever recorded the delivery. accepted + damaged ≤ delivered per item; the rest is
 * short. A note is required when anything is damaged or short. Response = CashRequest.
 */
// CONTRACT-PROPOSAL (CQ-73)
export const ReceiveDeliveryRequest = z.object({
  lines: z.array(z.object({ line_index: z.number().int().nonnegative(), accepted: z.number().nonnegative(), damaged: z.number().nonnegative() })).min(1),
  note: z.string().trim().optional(),
});
export type ReceiveDeliveryRequest = z.infer<typeof ReceiveDeliveryRequest>;

// CONTRACT-PROPOSAL (CQ-48): acknowledge-shortfall closes a request whose receipts and returned cash
// do not cover what was released. The unexplained balance stays (ADD-06, INV-17).
export const CASH_ACTIONS = ["approve", "reject", "release", "return-balance", "acknowledge-shortfall"] as const;
export type CashAction = (typeof CASH_ACTIONS)[number];

/** POST /cash-requests/{id}/{approve|reject|release|return-balance}; response = CashRequest. */
export const CashActionRequest = z.object({
  note: z.string().optional(),
  amount: Money.optional(),
  // CONTRACT-PROPOSAL (CQ-73): ADD-64 releasing a direct purchase records the payment to the
  // supplier and needs its reference (bank or mobile-money reference, cheque number).
  reference: z.string().trim().min(1).optional(),
});
export type CashActionRequest = z.infer<typeof CashActionRequest>;

/**
 * POST /cash-requests/{id}/receipts (multipart: file, amount).
 */
// CONTRACT-PROPOSAL: multipart `amount` encoding is not given. Proposed: fields `amount`
// (decimal string) and `currency`; response = the new Receipt.
export const UploadReceiptRequest = z.object({
  file: z.instanceof(Blob),
  amount: Money,
  // CONTRACT-PROPOSAL (CQ-59): a receipt (default) or a supplier's invoice; PDF or photo, 5 MB (ADD-28).
  kind: z.enum(["receipt", "invoice"]).optional(),
});
export type UploadReceiptRequest = z.infer<typeof UploadReceiptRequest>;

// CONTRACT-PROPOSAL: POST /receipts/{id}/{verify|reject} body/response not given.
// Proposed body { note? }; response = the updated Receipt.
// CONTRACT-PROPOSAL (CQ-48): verifying needs compared=true: the reviewer opened the file and compared
// it with the request (ADD-06).
export const ReceiptDecisionRequest = z.object({ note: z.string().optional(), compared: z.boolean().optional() });
export type ReceiptDecisionRequest = z.infer<typeof ReceiptDecisionRequest>;
export type ReceiptAction = "verify" | "reject";

export const CashRequestListParams = PageParams.extend({
  // CONTRACT-PROPOSAL: filters not listed; proposed section + state.
  section_id: Id.optional(),
  state: CashRequestState.optional(),
});
export type CashRequestListParams = z.infer<typeof CashRequestListParams>;

// --- after release (additions.md §L, CONTRACT-PROPOSAL CQ-82) ------------------------------------

/** POST /cash-requests/{id}/amendments (cash.request) → CashRequest. Only once money is released. */
export const AmendCashRequestRequest = z.object({
  reason: z.string().trim().min(1),
  extra: Money,
  lines: z.array(CashLine).optional(),
  charges: z.array(CashCharge).optional(),
});
export type AmendCashRequestRequest = z.infer<typeof AmendCashRequestRequest>;

/** POST /cash-requests/{id}/amendments/{aid}/{approve|reject}, …/closures/{cid}/{approve|reject} (cash.approve). A rejection needs a note. */
export const DecisionRequest = z.object({ note: z.string().trim().max(500).optional() });
export type DecisionRequest = z.infer<typeof DecisionRequest>;

/** POST /cash-requests/{id}/closures (delivery.receive) → CashRequest. */
export const ProposeClosureRequest = z.object({ lines: z.array(ClosureLine).min(1), reason: z.string().trim().min(1) });
export type ProposeClosureRequest = z.infer<typeof ProposeClosureRequest>;

/** POST /cash-requests/{id}/obligations (delivery.receive) → CashRequest. A replacement names the item and quantity; a refund or credit the amount. */
export const RaiseObligationRequest = z.object({
  kind: ObligationKind,
  reason: z.string().trim().min(1),
  line_index: z.number().int().nonnegative().optional(),
  quantity: z.number().positive().optional(),
  amount: Money.optional(),
});
export type RaiseObligationRequest = z.infer<typeof RaiseObligationRequest>;

/** POST /supplier-obligations/{id}/settle → SupplierObligation. Replaced: a Site manager; refunded or credited: the cashier. */
export const SettleObligationRequest = z.object({
  settlement: z.enum(["replaced", "refunded", "credited"]),
  note: z.string().trim().max(500).optional(),
  reference: z.string().trim().max(80).optional(),
  into_site_cash: z.boolean().optional(),
});
export type SettleObligationRequest = z.infer<typeof SettleObligationRequest>;

/** POST /supplier-obligations/{id}/waive (cash.approve, not whoever raised it) → SupplierObligation. */
export const WaiveObligationRequest = z.object({ reason: z.string().trim().min(1) });
export type WaiveObligationRequest = z.infer<typeof WaiveObligationRequest>;

/** GET /supplier-obligations?status= (cash.view). */
export const SupplierObligationListParams = PageParams.extend({ status: z.enum(["open", "settled", "waived"]).optional() });
export type SupplierObligationListParams = z.infer<typeof SupplierObligationListParams>;
