import type { CreatePayAdjustmentRequest, CreatePayPaymentRequest, CreatePayRunRequest, CreatePayTermsRequest, MyPayLine, Page, PageParams, PayRun, PayTerms, PayTermsListParams } from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { addPayAdjustment, approvePayRun, createPayRun, createPayTerms, getMyPay, getPayRun, listPayRuns, listPayTerms, recalculatePayRun, recordPayPayment } from "../endpoints/payroll";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function usePayTerms(params?: PayTermsListParams, options?: QueryOptions<Page<PayTerms>>) {
  return useQuery({ ...options, queryKey: queryKeys.pay.terms(params), queryFn: ({ signal }) => listPayTerms(params, { signal }) });
}

export function usePayRuns(params?: PageParams, options?: QueryOptions<Page<PayRun>>) {
  return useQuery({ ...options, queryKey: queryKeys.pay.runs(params), queryFn: ({ signal }) => listPayRuns(params, { signal }) });
}

export function usePayRun(id: string, options?: QueryOptions<PayRun>) {
  return useQuery({ ...options, queryKey: queryKeys.pay.run(id), queryFn: ({ signal }) => getPayRun(id, { signal }) });
}

/** ADD-74: the signed-in person's own pay from approved pay runs. */
export function useMyPay(options?: QueryOptions<MyPayLine[]>) {
  return useQuery({ ...options, queryKey: queryKeys.pay.mine(), queryFn: ({ signal }) => getMyPay({ signal }) });
}

/** Pay runs feed the five plans and the Executive's decisions, so those refresh too. */
const afterPay = (qc: Parameters<typeof invalidate>[0]) => invalidate(qc, queryKeys.pay.all(), queryKeys.executive.all());

export interface CreatePayTermsVariables extends IdempotentVariables {
  body: CreatePayTermsRequest;
}

export function useCreatePayTermsMutation(options?: CommandOptions<PayTerms, CreatePayTermsVariables>) {
  return useCommand(({ body }, idempotencyKey) => createPayTerms(body, { idempotencyKey }), afterPay, options);
}

export interface CreatePayRunVariables extends IdempotentVariables {
  body: CreatePayRunRequest;
}

export function useCreatePayRunMutation(options?: CommandOptions<PayRun, CreatePayRunVariables>) {
  return useCommand(({ body }, idempotencyKey) => createPayRun(body, { idempotencyKey }), afterPay, options);
}

export interface PayRunVariables extends IdempotentVariables {
  payRunId: string;
}

export function useRecalculatePayRunMutation(options?: CommandOptions<PayRun, PayRunVariables>) {
  return useCommand(({ payRunId }, idempotencyKey) => recalculatePayRun(payRunId, { idempotencyKey }), afterPay, options);
}

export function useApprovePayRunMutation(options?: CommandOptions<PayRun, PayRunVariables>) {
  return useCommand(({ payRunId }, idempotencyKey) => approvePayRun(payRunId, { idempotencyKey }), afterPay, options);
}

export interface PayAdjustmentVariables extends IdempotentVariables {
  payRunId: string;
  body: CreatePayAdjustmentRequest;
}

export function useAddPayAdjustmentMutation(options?: CommandOptions<PayRun, PayAdjustmentVariables>) {
  return useCommand(({ payRunId, body }, idempotencyKey) => addPayAdjustment(payRunId, body, { idempotencyKey }), afterPay, options);
}

export interface PayPaymentVariables extends IdempotentVariables {
  payRunId: string;
  body: CreatePayPaymentRequest;
}

export function useRecordPayPaymentMutation(options?: CommandOptions<PayRun, PayPaymentVariables>) {
  return useCommand(({ payRunId, body }, idempotencyKey) => recordPayPayment(payRunId, body, { idempotencyKey }), afterPay, options);
}
