import {
  MyPayLine,
  Paginated,
  PayRun,
  PayTerms,
  type CreatePayAdjustmentRequest,
  type CreatePayPaymentRequest,
  type CreatePayRunRequest,
  type CreatePayTermsRequest,
  type PageParams,
  type PayTermsListParams,
} from "@mine360/schemas";
import { z } from "zod";
import { call, requestConfig, seg, type RequestOptions } from "../http";

// CONTRACT-PROPOSAL (CQ-78): additions.md Phase 8, pay terms, pay runs and My pay (ADD-73, ADD-74).
export function listPayTerms(params?: PayTermsListParams, options?: RequestOptions) {
  return call("GET /pay-terms", Paginated(PayTerms), { ...requestConfig(options), method: "get", url: "/pay-terms", params });
}

export function createPayTerms(body: CreatePayTermsRequest, options?: RequestOptions) {
  return call("POST /pay-terms", PayTerms, { ...requestConfig(options), method: "post", url: "/pay-terms", data: body });
}

export function listPayRuns(params?: PageParams, options?: RequestOptions) {
  return call("GET /pay-runs", Paginated(PayRun), { ...requestConfig(options), method: "get", url: "/pay-runs", params });
}

export function getPayRun(id: string, options?: RequestOptions) {
  return call("GET /pay-runs/{id}", PayRun, { ...requestConfig(options), method: "get", url: `/pay-runs/${seg(id)}` });
}

export function createPayRun(body: CreatePayRunRequest, options?: RequestOptions) {
  return call("POST /pay-runs", PayRun, { ...requestConfig(options), method: "post", url: "/pay-runs", data: body });
}

export function recalculatePayRun(id: string, options?: RequestOptions) {
  return call("POST /pay-runs/{id}/recalculate", PayRun, { ...requestConfig(options), method: "post", url: `/pay-runs/${seg(id)}/recalculate` });
}

export function addPayAdjustment(id: string, body: CreatePayAdjustmentRequest, options?: RequestOptions) {
  return call("POST /pay-runs/{id}/adjustments", PayRun, { ...requestConfig(options), method: "post", url: `/pay-runs/${seg(id)}/adjustments`, data: body });
}

export function approvePayRun(id: string, options?: RequestOptions) {
  return call("POST /pay-runs/{id}/approve", PayRun, { ...requestConfig(options), method: "post", url: `/pay-runs/${seg(id)}/approve` });
}

export function recordPayPayment(id: string, body: CreatePayPaymentRequest, options?: RequestOptions) {
  return call("POST /pay-runs/{id}/payments", PayRun, { ...requestConfig(options), method: "post", url: `/pay-runs/${seg(id)}/payments`, data: body });
}

export function getMyPay(options?: RequestOptions) {
  return call("GET /me/pay", z.array(MyPayLine), { ...requestConfig(options), method: "get", url: "/me/pay" });
}
