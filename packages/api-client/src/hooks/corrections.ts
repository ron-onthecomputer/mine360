import type {
  Correction,
  CorrectionDecisionRequest,
  CorrectionListParams,
  CreateCorrectionRequest,
  CreateDelayNoteRequest,
  CreateProblemReportRequest,
  FieldReportReceipt,
  Page,
} from "@mine360/schemas";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { createCorrection, decideCorrection, listCorrections } from "../endpoints/corrections";
import { createDelayNote, createProblemReport } from "../endpoints/field-reports";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useCorrections(params?: CorrectionListParams, options?: QueryOptions<Page<Correction>>) {
  return useQuery({ ...options, queryKey: queryKeys.corrections.list(params), queryFn: ({ signal }) => listCorrections(params, { signal }) });
}

export interface CreateCorrectionVariables extends IdempotentVariables {
  body: CreateCorrectionRequest;
}

export function useCreateCorrectionMutation(options?: CommandOptions<Correction, CreateCorrectionVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createCorrection(body, { idempotencyKey }),
    (queryClient) => invalidate(queryClient, queryKeys.corrections.all()),
    options,
  );
}

/** An accepted correction changes the target record, so its owner's queries refresh too. */
function afterDecision(queryClient: QueryClient, correction: Correction) {
  const keys: (readonly unknown[])[] = [queryKeys.corrections.all()];
  if (correction.decision === "accepted") {
    if (correction.target_type.startsWith("deployment")) keys.push(queryKeys.deployments.all());
    if (correction.target_type.startsWith("attendance")) keys.push(queryKeys.attendance.all());
    if (correction.target_type.startsWith("fuel")) keys.push(queryKeys.fuel.all());
    if (correction.target_type.startsWith("material")) keys.push(queryKeys.production.all());
    if (correction.target_type.startsWith("cash")) keys.push(queryKeys.cash.all());
  }
  return invalidate(queryClient, ...keys);
}

export interface DecideCorrectionVariables extends IdempotentVariables {
  correctionId: string;
  body: CorrectionDecisionRequest;
}

/** The server refuses a decision by the requester themself (INV-21). */
export function useDecideCorrectionMutation(options?: CommandOptions<Correction, DecideCorrectionVariables>) {
  return useCommand(
    ({ correctionId, body }, idempotencyKey) => decideCorrection(correctionId, body, { idempotencyKey }),
    (queryClient, correction) => afterDecision(queryClient, correction),
    options,
  );
}

export interface ProblemReportVariables extends IdempotentVariables {
  body: CreateProblemReportRequest;
}

/** Online send of a problem report. Offline queuing is @mine360/offline (INV-22). */
export function useCreateProblemReportMutation(options?: CommandOptions<FieldReportReceipt, ProblemReportVariables>) {
  return useCommand(({ body }, idempotencyKey) => createProblemReport(body, { idempotencyKey }), () => undefined, options);
}

export interface DelayNoteVariables extends IdempotentVariables {
  body: CreateDelayNoteRequest;
}

export function useCreateDelayNoteMutation(options?: CommandOptions<FieldReportReceipt, DelayNoteVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createDelayNote(body, { idempotencyKey }),
    (queryClient, _receipt, { body }) => invalidate(queryClient, queryKeys.deployments.detail(body.deployment_id)),
    options,
  );
}
