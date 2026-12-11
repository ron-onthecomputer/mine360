import {
  CashBook,
  CashBookLine,
  CashRequest,
  ExchangeRate,
  Paginated,
  Receipt,
  SupplierObligation,
  type AmendCashRequestRequest,
  type CashBookParams,
  type CreateCashBookEntryRequest,
  type DecisionRequest,
  type ProposeClosureRequest,
  type RaiseObligationRequest,
  type SettleObligationRequest,
  type SupplierObligationListParams,
  type WaiveObligationRequest,
  type CashAction,
  type CashActionRequest,
  type CashRequestListParams,
  type CreateCashRequestRequest,
  type CreateExchangeRateRequest,
  type PageParams,
  type ReceiveDeliveryRequest,
  type RecordDeliveryRequest,
  type ReviseCashRequestRequest,
  type ReceiptAction,
  type ReceiptDecisionRequest,
  type UploadReceiptRequest,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

export function listCashRequests(params?: CashRequestListParams, options?: RequestOptions) {
  return call("GET /cash-requests", Paginated(CashRequest), { ...requestConfig(options), method: "get", url: "/cash-requests", params });
}

export function createCashRequest(body: CreateCashRequestRequest, options?: RequestOptions) {
  return call("POST /cash-requests", CashRequest, { ...requestConfig(options), method: "post", url: "/cash-requests", data: body });
}

/** approve | reject | release | return-balance. Approvals need the server (INV-23). */
export function cashRequestAction(
  cashRequestId: string,
  action: CashAction,
  body: CashActionRequest,
  options?: RequestOptions,
) {
  return call(`POST /cash-requests/{id}/${action}`, CashRequest, {
    ...requestConfig(options),
    method: "post",
    url: `/cash-requests/${seg(cashRequestId)}/${action}`,
    data: body,
  });
}

/** Multipart upload: file, amount (decimal string), currency. */
export function uploadReceipt(cashRequestId: string, body: UploadReceiptRequest, options?: RequestOptions) {
  const form = new FormData();
  form.append("file", body.file);
  form.append("amount", body.amount.amount);
  form.append("currency", body.amount.currency);
  if (body.kind) form.append("kind", body.kind);
  return call("POST /cash-requests/{id}/receipts", Receipt, {
    ...requestConfig(options),
    method: "post",
    url: `/cash-requests/${seg(cashRequestId)}/receipts`,
    data: form,
  });
}

export function receiptAction(receiptId: string, action: ReceiptAction, body: ReceiptDecisionRequest, options?: RequestOptions) {
  return call(`POST /receipts/{id}/${action}`, Receipt, {
    ...requestConfig(options),
    method: "post",
    url: `/receipts/${seg(receiptId)}/${action}`,
    data: body,
  });
}

/** ADD-63 (CQ-72): change a request before release; a new version needs fresh approval. */
export function reviseCashRequest(cashRequestId: string, body: ReviseCashRequestRequest, options?: RequestOptions) {
  return call("POST /cash-requests/{id}/revise", CashRequest, {
    ...requestConfig(options),
    method: "post",
    url: `/cash-requests/${seg(cashRequestId)}/revise`,
    data: body,
  });
}

/** ADD-62a (CQ-72): ZWG per USD rates, newest first. */
export function listExchangeRates(params?: PageParams, options?: RequestOptions) {
  return call("GET /exchange-rates", Paginated(ExchangeRate), { ...requestConfig(options), method: "get", url: "/exchange-rates", params });
}

export function createExchangeRate(body: CreateExchangeRateRequest, options?: RequestOptions) {
  return call("POST /exchange-rates", ExchangeRate, { ...requestConfig(options), method: "post", url: "/exchange-rates", data: body });
}

/** ADD-65 (CQ-73): goods delivered on site (delivery.record). */
export function recordDelivery(cashRequestId: string, body: RecordDeliveryRequest, options?: RequestOptions) {
  return call("POST /cash-requests/{id}/deliveries", CashRequest, {
    ...requestConfig(options),
    method: "post",
    url: `/cash-requests/${seg(cashRequestId)}/deliveries`,
    data: body,
  });
}

/** ADD-65: the Site manager's check of a delivery; never by whoever recorded it. */
export function receiveDelivery(cashRequestId: string, deliveryId: string, body: ReceiveDeliveryRequest, options?: RequestOptions) {
  return call("POST /cash-requests/{id}/deliveries/{delivery_id}/receive", CashRequest, {
    ...requestConfig(options),
    method: "post",
    url: `/cash-requests/${seg(cashRequestId)}/deliveries/${seg(deliveryId)}/receive`,
    data: body,
  });
}

// --- after release (additions.md §L, CQ-82) ------------------------------------------------------

/** A change after release: the extra and the new total, approved before the cashier releases the extra. */
export function amendCashRequest(cashRequestId: string, body: AmendCashRequestRequest, options?: RequestOptions) {
  return call("POST /cash-requests/{id}/amendments", CashRequest, { ...requestConfig(options), method: "post", url: `/cash-requests/${seg(cashRequestId)}/amendments`, data: body });
}

export type FollowupDecision = "approve" | "reject";

export function decideAmendment(cashRequestId: string, amendmentId: string, decision: FollowupDecision, body: DecisionRequest, options?: RequestOptions) {
  return call(`POST /cash-requests/{id}/amendments/{amendment_id}/${decision}`, CashRequest, {
    ...requestConfig(options),
    method: "post",
    url: `/cash-requests/${seg(cashRequestId)}/amendments/${seg(amendmentId)}/${decision}`,
    data: body,
  });
}

/** The Site manager proposes closing quantities that will never arrive; an executive decides. */
export function proposeClosure(cashRequestId: string, body: ProposeClosureRequest, options?: RequestOptions) {
  return call("POST /cash-requests/{id}/closures", CashRequest, { ...requestConfig(options), method: "post", url: `/cash-requests/${seg(cashRequestId)}/closures`, data: body });
}

export function decideClosure(cashRequestId: string, closureId: string, decision: FollowupDecision, body: DecisionRequest, options?: RequestOptions) {
  return call(`POST /cash-requests/{id}/closures/{closure_id}/${decision}`, CashRequest, {
    ...requestConfig(options),
    method: "post",
    url: `/cash-requests/${seg(cashRequestId)}/closures/${seg(closureId)}/${decision}`,
    data: body,
  });
}

/** What the supplier owes: a replacement, refund or credit. */
export function raiseObligation(cashRequestId: string, body: RaiseObligationRequest, options?: RequestOptions) {
  return call("POST /cash-requests/{id}/obligations", CashRequest, { ...requestConfig(options), method: "post", url: `/cash-requests/${seg(cashRequestId)}/obligations`, data: body });
}

export function listSupplierObligations(params?: SupplierObligationListParams, options?: RequestOptions) {
  return call("GET /supplier-obligations", Paginated(SupplierObligation), { ...requestConfig(options), method: "get", url: "/supplier-obligations", params });
}

export function settleObligation(obligationId: string, body: SettleObligationRequest, options?: RequestOptions) {
  return call("POST /supplier-obligations/{id}/settle", SupplierObligation, { ...requestConfig(options), method: "post", url: `/supplier-obligations/${seg(obligationId)}/settle`, data: body });
}

export function waiveObligation(obligationId: string, body: WaiveObligationRequest, options?: RequestOptions) {
  return call("POST /supplier-obligations/{id}/waive", SupplierObligation, { ...requestConfig(options), method: "post", url: `/supplier-obligations/${seg(obligationId)}/waive`, data: body });
}

// --- the site cash book (additions.md §L, CQ-83) ------------------------------------------------

export function getCashBook(params: CashBookParams, options?: RequestOptions) {
  return call("GET /cash-book", CashBook, { ...requestConfig(options), method: "get", url: "/cash-book", params });
}

export function createCashBookEntry(body: CreateCashBookEntryRequest, options?: RequestOptions) {
  return call("POST /cash-book/entries", CashBookLine, { ...requestConfig(options), method: "post", url: "/cash-book/entries", data: body });
}
