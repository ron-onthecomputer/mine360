import {
  CashRequest,
  Paginated,
  Receipt,
  type CashAction,
  type CashActionRequest,
  type CashRequestListParams,
  type CreateCashRequestRequest,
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
