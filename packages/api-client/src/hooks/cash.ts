import type {
  CashAction,
  CashActionRequest,
  CashRequest,
  CashRequestListParams,
  CreateCashRequestRequest,
  Page,
  Receipt,
  ReceiptAction,
  ReceiptDecisionRequest,
  UploadReceiptRequest,
} from "@mine360/schemas";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { cashRequestAction, createCashRequest, listCashRequests, receiptAction, uploadReceipt } from "../endpoints/cash";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useCashRequests(params?: CashRequestListParams, options?: QueryOptions<Page<CashRequest>>) {
  return useQuery({ ...options, queryKey: queryKeys.cash.list(params), queryFn: ({ signal }) => listCashRequests(params, { signal }) });
}

/** Cash totals feed the overview (spend today, unexplained balance) and the budget's spent (ADD-39). */
const afterCashChange = (queryClient: QueryClient) =>
  invalidate(queryClient, queryKeys.cash.all(), queryKeys.overview.all(), queryKeys.budget.all(), queryKeys.dashboard.all(), queryKeys.executive.all());

export interface CreateCashRequestVariables extends IdempotentVariables {
  body: CreateCashRequestRequest;
}

export function useCreateCashRequestMutation(options?: CommandOptions<CashRequest, CreateCashRequestVariables>) {
  return useCommand(({ body }, idempotencyKey) => createCashRequest(body, { idempotencyKey }), afterCashChange, options);
}

export interface CashActionVariables extends IdempotentVariables {
  cashRequestId: string;
  action: CashAction;
  body: CashActionRequest;
}

/** approve | reject | release | return-balance. Approvals need the server (INV-23). */
export function useCashRequestActionMutation(options?: CommandOptions<CashRequest, CashActionVariables>) {
  return useCommand(
    ({ cashRequestId, action, body }, idempotencyKey) => cashRequestAction(cashRequestId, action, body, { idempotencyKey }),
    afterCashChange,
    options,
  );
}

export interface UploadReceiptVariables extends IdempotentVariables {
  cashRequestId: string;
  body: UploadReceiptRequest;
}

export function useUploadReceiptMutation(options?: CommandOptions<Receipt, UploadReceiptVariables>) {
  return useCommand(
    ({ cashRequestId, body }, idempotencyKey) => uploadReceipt(cashRequestId, body, { idempotencyKey }),
    afterCashChange,
    options,
  );
}

export interface ReceiptActionVariables extends IdempotentVariables {
  receiptId: string;
  action: ReceiptAction;
  body: ReceiptDecisionRequest;
}

export function useReceiptActionMutation(options?: CommandOptions<Receipt, ReceiptActionVariables>) {
  return useCommand(
    ({ receiptId, action, body }, idempotencyKey) => receiptAction(receiptId, action, body, { idempotencyKey }),
    afterCashChange,
    options,
  );
}
