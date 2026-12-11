import type {
  CreateHireOvertimeTermsRequest,
  CreateHireAgreementRequest,
  CreateHireTimeEntryRequest,
  EndHireAgreementRequest,
  HireAgreementDetail,
  HireAgreementListParams,
  HireAgreementSummary,
  Page,
  RecordHireMoneyRequest,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import {
  addHireOvertimeTerms,
  createHireAgreement,
  endHireAgreement,
  getHireAgreement,
  listHireAgreements,
  recordHireInvoice,
  recordHirePayment,
  recordHireTime,
  verifyHireTime,
} from "../endpoints/hire";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useHireAgreements(params?: HireAgreementListParams, options?: QueryOptions<Page<HireAgreementSummary>>) {
  return useQuery({ ...options, queryKey: queryKeys.hire.list(params), queryFn: ({ signal }) => listHireAgreements(params, { signal }) });
}

export function useHireAgreement(id: string, options?: QueryOptions<HireAgreementDetail>) {
  return useQuery({ ...options, queryKey: queryKeys.hire.detail(id), queryFn: ({ signal }) => getHireAgreement(id, { signal }) });
}

/** Every hire command answers the agreement's detail; the lists and that detail are refreshed. */
function useHireCommand<V extends IdempotentVariables>(send: (v: V, key: string) => Promise<HireAgreementDetail>, options?: CommandOptions<HireAgreementDetail, V>) {
  return useCommand(
    send,
    (qc, detail) => {
      qc.setQueryData(queryKeys.hire.detail(detail.agreement.id), detail);
      return invalidate(qc, queryKeys.hire.all());
    },
    options,
  );
}

export interface CreateHireAgreementVariables extends IdempotentVariables {
  body: CreateHireAgreementRequest;
}

export function useCreateHireAgreementMutation(options?: CommandOptions<HireAgreementDetail, CreateHireAgreementVariables>) {
  return useHireCommand(({ body }, idempotencyKey) => createHireAgreement(body, { idempotencyKey }), options);
}

export interface HireTimeVariables extends IdempotentVariables {
  agreementId: string;
  body: CreateHireTimeEntryRequest;
}

export function useRecordHireTimeMutation(options?: CommandOptions<HireAgreementDetail, HireTimeVariables>) {
  return useHireCommand(({ agreementId, body }, idempotencyKey) => recordHireTime(agreementId, body, { idempotencyKey }), options);
}

export interface VerifyHireTimeVariables extends IdempotentVariables {
  agreementId: string;
  entryId: string;
}

export function useVerifyHireTimeMutation(options?: CommandOptions<HireAgreementDetail, VerifyHireTimeVariables>) {
  return useHireCommand(({ agreementId, entryId }, idempotencyKey) => verifyHireTime(agreementId, entryId, { idempotencyKey }), options);
}

export interface HireMoneyVariables extends IdempotentVariables {
  agreementId: string;
  kind: "invoice" | "payment";
  body: RecordHireMoneyRequest;
}

export function useRecordHireMoneyMutation(options?: CommandOptions<HireAgreementDetail, HireMoneyVariables>) {
  return useHireCommand(
    ({ agreementId, kind, body }, idempotencyKey) => (kind === "invoice" ? recordHireInvoice(agreementId, body, { idempotencyKey }) : recordHirePayment(agreementId, body, { idempotencyKey })),
    options,
  );
}

export interface EndHireVariables extends IdempotentVariables {
  agreementId: string;
  body: EndHireAgreementRequest;
}

export function useEndHireAgreementMutation(options?: CommandOptions<HireAgreementDetail, EndHireVariables>) {
  return useHireCommand(({ agreementId, body }, idempotencyKey) => endHireAgreement(agreementId, body, { idempotencyKey }), options);
}

export interface HireOvertimeVariables extends IdempotentVariables {
  agreementId: string;
  body: CreateHireOvertimeTermsRequest;
}

export function useAddHireOvertimeTermsMutation(options?: CommandOptions<HireAgreementDetail, HireOvertimeVariables>) {
  return useHireCommand(({ agreementId, body }, idempotencyKey) => addHireOvertimeTerms(agreementId, body, { idempotencyKey }), options);
}
