import type {
  AmendCashRequestRequest,
  CashBook,
  CashBookLine,
  CashBookParams,
  CreateCashBookEntryRequest,
  DecisionRequest,
  ProposeClosureRequest,
  RaiseObligationRequest,
  SettleObligationRequest,
  SupplierObligation,
  SupplierObligationListParams,
  WaiveObligationRequest,
  CashAction,
  CashActionRequest,
  CashRequest,
  CashRequestListParams,
  CreateCashRequestRequest,
  CreateExchangeRateRequest,
  ExchangeRate,
  Page,
  PageParams,
  Receipt,
  ReceiptAction,
  ReceiptDecisionRequest,
  ReceiveDeliveryRequest,
  RecordDeliveryRequest,
  ReviseCashRequestRequest,
  UploadReceiptRequest,
} from "@mine360/schemas";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import {
  amendCashRequest,
  createCashBookEntry,
  decideAmendment,
  decideClosure,
  getCashBook,
  listSupplierObligations,
  proposeClosure,
  raiseObligation,
  settleObligation,
  waiveObligation,
  type FollowupDecision,
  cashRequestAction,
  createCashRequest,
  createExchangeRate,
  listCashRequests,
  listExchangeRates,
  receiptAction,
  receiveDelivery,
  recordDelivery,
  reviseCashRequest,
  uploadReceipt,
} from "../endpoints/cash";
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

export interface ReviseCashRequestVariables extends IdempotentVariables {
  cashRequestId: string;
  body: ReviseCashRequestRequest;
}

/** ADD-63: a material change before release makes a new version that needs fresh approval. */
export function useReviseCashRequestMutation(options?: CommandOptions<CashRequest, ReviseCashRequestVariables>) {
  return useCommand(
    ({ cashRequestId, body }, idempotencyKey) => reviseCashRequest(cashRequestId, body, { idempotencyKey }),
    afterCashChange,
    options,
  );
}

export function useExchangeRates(params?: PageParams, options?: QueryOptions<Page<ExchangeRate>>) {
  return useQuery({ ...options, queryKey: queryKeys.cash.rates(params), queryFn: ({ signal }) => listExchangeRates(params, { signal }) });
}

export interface CreateExchangeRateVariables extends IdempotentVariables {
  body: CreateExchangeRateRequest;
}

/** ADD-62a: a new rate may unblock ZWG requests, so cash lists refresh too. */
export function useCreateExchangeRateMutation(options?: CommandOptions<ExchangeRate, CreateExchangeRateVariables>) {
  return useCommand(({ body }, idempotencyKey) => createExchangeRate(body, { idempotencyKey }), afterCashChange, options);
}

export interface RecordDeliveryVariables extends IdempotentVariables {
  cashRequestId: string;
  body: RecordDeliveryRequest;
}

/** ADD-65: goods delivered on site. */
export function useRecordDeliveryMutation(options?: CommandOptions<CashRequest, RecordDeliveryVariables>) {
  return useCommand(({ cashRequestId, body }, idempotencyKey) => recordDelivery(cashRequestId, body, { idempotencyKey }), afterCashChange, options);
}

export interface ReceiveDeliveryVariables extends IdempotentVariables {
  cashRequestId: string;
  deliveryId: string;
  body: ReceiveDeliveryRequest;
}

/** ADD-65: the Site manager confirms what was received. */
export function useReceiveDeliveryMutation(options?: CommandOptions<CashRequest, ReceiveDeliveryVariables>) {
  return useCommand(
    ({ cashRequestId, deliveryId, body }, idempotencyKey) => receiveDelivery(cashRequestId, deliveryId, body, { idempotencyKey }),
    afterCashChange,
    options,
  );
}

// --- after release (additions.md §L, CQ-82) ------------------------------------------------------

export interface AmendCashVariables extends IdempotentVariables {
  cashRequestId: string;
  body: AmendCashRequestRequest;
}

export function useAmendCashRequestMutation(options?: CommandOptions<CashRequest, AmendCashVariables>) {
  return useCommand(({ cashRequestId, body }, idempotencyKey) => amendCashRequest(cashRequestId, body, { idempotencyKey }), afterCashChange, options);
}

export interface FollowupDecisionVariables extends IdempotentVariables {
  cashRequestId: string;
  /** The amendment or closure being decided. */
  id: string;
  decision: FollowupDecision;
  body: DecisionRequest;
}

export function useDecideAmendmentMutation(options?: CommandOptions<CashRequest, FollowupDecisionVariables>) {
  return useCommand(({ cashRequestId, id, decision, body }, idempotencyKey) => decideAmendment(cashRequestId, id, decision, body, { idempotencyKey }), afterCashChange, options);
}

export interface ProposeClosureVariables extends IdempotentVariables {
  cashRequestId: string;
  body: ProposeClosureRequest;
}

export function useProposeClosureMutation(options?: CommandOptions<CashRequest, ProposeClosureVariables>) {
  return useCommand(({ cashRequestId, body }, idempotencyKey) => proposeClosure(cashRequestId, body, { idempotencyKey }), afterCashChange, options);
}

export function useDecideClosureMutation(options?: CommandOptions<CashRequest, FollowupDecisionVariables>) {
  return useCommand(({ cashRequestId, id, decision, body }, idempotencyKey) => decideClosure(cashRequestId, id, decision, body, { idempotencyKey }), afterCashChange, options);
}

export interface RaiseObligationVariables extends IdempotentVariables {
  cashRequestId: string;
  body: RaiseObligationRequest;
}

export function useRaiseObligationMutation(options?: CommandOptions<CashRequest, RaiseObligationVariables>) {
  return useCommand(({ cashRequestId, body }, idempotencyKey) => raiseObligation(cashRequestId, body, { idempotencyKey }), afterCashChange, options);
}

export function useSupplierObligations(params?: SupplierObligationListParams, options?: QueryOptions<Page<SupplierObligation>>) {
  return useQuery({ ...options, queryKey: queryKeys.cash.obligations(params), queryFn: ({ signal }) => listSupplierObligations(params, { signal }) });
}

export interface SettleObligationVariables extends IdempotentVariables {
  obligationId: string;
  body: SettleObligationRequest;
}

export function useSettleObligationMutation(options?: CommandOptions<SupplierObligation, SettleObligationVariables>) {
  return useCommand(({ obligationId, body }, idempotencyKey) => settleObligation(obligationId, body, { idempotencyKey }), afterCashChange, options);
}

export interface WaiveObligationVariables extends IdempotentVariables {
  obligationId: string;
  body: WaiveObligationRequest;
}

export function useWaiveObligationMutation(options?: CommandOptions<SupplierObligation, WaiveObligationVariables>) {
  return useCommand(({ obligationId, body }, idempotencyKey) => waiveObligation(obligationId, body, { idempotencyKey }), afterCashChange, options);
}

// --- the site cash book (additions.md §L, CQ-83) ------------------------------------------------

export function useCashBook(params: CashBookParams, options?: QueryOptions<CashBook>) {
  return useQuery({ ...options, queryKey: queryKeys.cash.book(params), queryFn: ({ signal }) => getCashBook(params, { signal }) });
}

export interface CashBookEntryVariables extends IdempotentVariables {
  body: CreateCashBookEntryRequest;
}

export function useCreateCashBookEntryMutation(options?: CommandOptions<CashBookLine, CashBookEntryVariables>) {
  return useCommand(({ body }, idempotencyKey) => createCashBookEntry(body, { idempotencyKey }), afterCashChange, options);
}
