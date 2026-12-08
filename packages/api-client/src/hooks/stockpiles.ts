import type {
  CreateStockpileRequest,
  CreateWashPlantRunRequest,
  Equipment,
  Page,
  PageParams,
  SetCarryCapacityRequest,
  Stockpile,
  StockpileSummary,
  StockpileSummaryParams,
  TripCount,
  TripCountListParams,
  WashPlantRun,
  WashPlantRunListParams,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import {
  archiveStockpile,
  createStockpile,
  createWashPlantRun,
  getStockpileSummary,
  listStockpiles,
  listTripCounts,
  listWashPlantRuns,
  setCarryCapacity,
} from "../endpoints/stockpiles";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useStockpiles(params?: PageParams, options?: QueryOptions<Page<Stockpile>>) {
  return useQuery({ ...options, queryKey: queryKeys.stockpiles.list(params), queryFn: ({ signal }) => listStockpiles(params, { signal }) });
}

/** ADD-46: each pile's trips, estimate and survey for a day. */
export function useStockpileSummary(params: StockpileSummaryParams, options?: QueryOptions<StockpileSummary>) {
  return useQuery({ ...options, queryKey: queryKeys.stockpiles.summary(params), queryFn: ({ signal }) => getStockpileSummary(params, { signal }) });
}

export function useTripCounts(params?: TripCountListParams, options?: QueryOptions<Page<TripCount>>) {
  return useQuery({ ...options, queryKey: queryKeys.tripCounts.list(params), queryFn: ({ signal }) => listTripCounts(params, { signal }) });
}

export function useWashPlantRuns(params?: WashPlantRunListParams, options?: QueryOptions<Page<WashPlantRun>>) {
  return useQuery({ ...options, queryKey: queryKeys.washPlantRuns.list(params), queryFn: ({ signal }) => listWashPlantRuns(params, { signal }) });
}

export interface CreateStockpileVariables extends IdempotentVariables {
  body: CreateStockpileRequest;
}

export function useCreateStockpileMutation(options?: CommandOptions<Stockpile, CreateStockpileVariables>) {
  return useCommand(({ body }, idempotencyKey) => createStockpile(body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.stockpiles.all()), options);
}

export interface ArchiveStockpileVariables extends IdempotentVariables {
  pileId: string;
}

export function useArchiveStockpileMutation(options?: CommandOptions<Stockpile, ArchiveStockpileVariables>) {
  return useCommand(({ pileId }, idempotencyKey) => archiveStockpile(pileId, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.stockpiles.all()), options);
}

export interface CreateWashPlantRunVariables extends IdempotentVariables {
  body: CreateWashPlantRunRequest;
}

/** ADD-47: also writes the fed and gold stage records, so the funnel and the piles change. */
export function useCreateWashPlantRunMutation(options?: CommandOptions<WashPlantRun, CreateWashPlantRunVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createWashPlantRun(body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.washPlantRuns.all(), queryKeys.stockpiles.all(), queryKeys.production.all(), queryKeys.productionPlans.all()),
    options,
  );
}

export interface SetCarryCapacityVariables extends IdempotentVariables {
  equipmentId: string;
  body: SetCarryCapacityRequest;
}

export function useSetCarryCapacityMutation(options?: CommandOptions<Equipment, SetCarryCapacityVariables>) {
  return useCommand(
    ({ equipmentId, body }, idempotencyKey) => setCarryCapacity(equipmentId, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.equipment.all(), queryKeys.stockpiles.all(), queryKeys.productionPlans.all()),
    options,
  );
}
