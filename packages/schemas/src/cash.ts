import { z } from "zod";
import { BudgetCategory, CashBudgetCheck } from "./budget";
import { Id, IsoDateTime, Money, PageParams } from "./common";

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

export const CashEvent = z.object({
  id: Id,
  kind: z.string(),
  amount: Money.nullish(),
  actor_name: z.string(),
  occurred_at: IsoDateTime,
  note: z.string().nullish(),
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
});
export type CashRequest = z.infer<typeof CashRequest>;

// CONTRACT-PROPOSAL: POST /cash-requests body not spelled out. Proposed below; response = CashRequest.
// CONTRACT-PROPOSAL (CQ-67): ADD-39 every request names a budget category. Within the remaining
// approved budget it is approved at once by the System; otherwise it waits for the Boss.
export const CreateCashRequestRequest = z.object({
  section_id: Id,
  purpose: z.string().trim().min(1),
  amount: Money,
  category: BudgetCategory,
});
export type CreateCashRequestRequest = z.infer<typeof CreateCashRequestRequest>;

// CONTRACT-PROPOSAL (CQ-48): acknowledge-shortfall closes a request whose receipts and returned cash
// do not cover what was released. The unexplained balance stays (ADD-06, INV-17).
export const CASH_ACTIONS = ["approve", "reject", "release", "return-balance", "acknowledge-shortfall"] as const;
export type CashAction = (typeof CASH_ACTIONS)[number];

/** POST /cash-requests/{id}/{approve|reject|release|return-balance}; response = CashRequest. */
export const CashActionRequest = z.object({
  note: z.string().optional(),
  amount: Money.optional(),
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
