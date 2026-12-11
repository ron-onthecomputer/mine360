import type {
  CleanProductionListParams,
  CleanProductionRecord,
  CleanProductionTimeRequest,
  CreateCleanProductionRequest,
  ExplainCleanProductionRequest,
  HandOverCleanProductionRequest,
  Page,
  RecordCleanWeighingRequest,
  SetWashPlantTargetRequest,
  UpdateWashPlantSettingsRequest,
  WashPlantDay,
  WashPlantDayParams,
  WashPlantLimits,
  WashPlantLimitsParams,
  WashPlantSettings,
  WashPlantTarget,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import {
  createCleanProduction,
  explainCleanProduction,
  finishCleanProduction,
  getCleanProduction,
  getWashPlantDay,
  getWashPlantLimits,
  getWashPlantSettings,
  handOverCleanProduction,
  listCleanProduction,
  recordCleanWeighing,
  setWashPlantTarget,
  startCleanProduction,
  updateWashPlantSettings,
  verifyCleanWeighing,
} from "../endpoints/wash-plant";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useWashPlantSettings(options?: QueryOptions<WashPlantSettings>) {
  return useQuery({ ...options, queryKey: queryKeys.washPlant.settings(), queryFn: ({ signal }) => getWashPlantSettings({ signal }) });
}

/** ADD-69: the four limits for a shift and pile, and the one that binds. */
export function useWashPlantLimits(params: WashPlantLimitsParams, options?: QueryOptions<WashPlantLimits>) {
  return useQuery({ ...options, queryKey: queryKeys.washPlant.limits(params), queryFn: ({ signal }) => getWashPlantLimits(params, { signal }) });
}

export function useWashPlantDay(params: WashPlantDayParams, options?: QueryOptions<WashPlantDay>) {
  return useQuery({ ...options, queryKey: queryKeys.washPlant.day(params), queryFn: ({ signal }) => getWashPlantDay(params, { signal }) });
}

export interface UpdateWashPlantSettingsVariables extends IdempotentVariables {
  body: UpdateWashPlantSettingsRequest;
}

export function useUpdateWashPlantSettingsMutation(options?: CommandOptions<WashPlantSettings, UpdateWashPlantSettingsVariables>) {
  return useCommand(({ body }, idempotencyKey) => updateWashPlantSettings(body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.washPlant.all()), options);
}

export interface SetWashPlantTargetVariables extends IdempotentVariables {
  shiftId: string;
  body: SetWashPlantTargetRequest;
}

export function useSetWashPlantTargetMutation(options?: CommandOptions<WashPlantTarget, SetWashPlantTargetVariables>) {
  return useCommand(({ shiftId, body }, idempotencyKey) => setWashPlantTarget(shiftId, body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.washPlant.all()), options);
}

export function useCleanProductionList(params?: CleanProductionListParams, options?: QueryOptions<Page<CleanProductionRecord>>) {
  return useQuery({ ...options, queryKey: queryKeys.cleanProduction.list(params), queryFn: ({ signal }) => listCleanProduction(params, { signal }) });
}

export function useCleanProduction(id: string, options?: QueryOptions<CleanProductionRecord>) {
  return useQuery({ ...options, queryKey: queryKeys.cleanProduction.detail(id), queryFn: ({ signal }) => getCleanProduction(id, { signal }) });
}

/** A verified gold weighing may add a gold_recovered stage record, so production is refreshed too. */
const afterClean = (qc: Parameters<typeof invalidate>[0]) => invalidate(qc, queryKeys.cleanProduction.all(), queryKeys.production.all());

export interface CreateCleanProductionVariables extends IdempotentVariables {
  body: CreateCleanProductionRequest;
}

export function useCreateCleanProductionMutation(options?: CommandOptions<CleanProductionRecord, CreateCleanProductionVariables>) {
  return useCommand(({ body }, idempotencyKey) => createCleanProduction(body, { idempotencyKey }), afterClean, options);
}

export interface CleanProductionTimeVariables extends IdempotentVariables {
  id: string;
  step: "start" | "finish";
  body: CleanProductionTimeRequest;
}

export function useCleanProductionTimeMutation(options?: CommandOptions<CleanProductionRecord, CleanProductionTimeVariables>) {
  return useCommand(
    ({ id, step, body }, idempotencyKey) => (step === "start" ? startCleanProduction(id, body, { idempotencyKey }) : finishCleanProduction(id, body, { idempotencyKey })),
    afterClean,
    options,
  );
}

export interface RecordCleanWeighingVariables extends IdempotentVariables {
  id: string;
  body: RecordCleanWeighingRequest;
}

export function useRecordCleanWeighingMutation(options?: CommandOptions<CleanProductionRecord, RecordCleanWeighingVariables>) {
  return useCommand(({ id, body }, idempotencyKey) => recordCleanWeighing(id, body, { idempotencyKey }), afterClean, options);
}

export interface VerifyCleanWeighingVariables extends IdempotentVariables {
  id: string;
  weighingId: string;
}

export function useVerifyCleanWeighingMutation(options?: CommandOptions<CleanProductionRecord, VerifyCleanWeighingVariables>) {
  return useCommand(({ id, weighingId }, idempotencyKey) => verifyCleanWeighing(id, weighingId, { idempotencyKey }), afterClean, options);
}

export interface ExplainCleanProductionVariables extends IdempotentVariables {
  id: string;
  body: ExplainCleanProductionRequest;
}

export function useExplainCleanProductionMutation(options?: CommandOptions<CleanProductionRecord, ExplainCleanProductionVariables>) {
  return useCommand(({ id, body }, idempotencyKey) => explainCleanProduction(id, body, { idempotencyKey }), afterClean, options);
}

export interface HandOverCleanProductionVariables extends IdempotentVariables {
  id: string;
  body: HandOverCleanProductionRequest;
}

export function useHandOverCleanProductionMutation(options?: CommandOptions<CleanProductionRecord, HandOverCleanProductionVariables>) {
  return useCommand(({ id, body }, idempotencyKey) => handOverCleanProduction(id, body, { idempotencyKey }), afterClean, options);
}
