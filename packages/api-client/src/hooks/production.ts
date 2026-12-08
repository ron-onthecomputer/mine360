import type {
  CostPerTonne,
  CreateMaterialRecordRequest,
  MaterialRecord,
  MaterialRecordListParams,
  Page,
  ProductionFunnel,
  ProductionPeriodParams,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { createMaterialRecord, getCostPerTonne, getProductionFunnel, listMaterialRecords } from "../endpoints/production";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useMaterialRecords(params?: MaterialRecordListParams, options?: QueryOptions<Page<MaterialRecord>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.production.records(params),
    queryFn: ({ signal }) => listMaterialRecords(params, { signal }),
  });
}

export function useProductionFunnel(params: ProductionPeriodParams, options?: QueryOptions<ProductionFunnel>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.production.funnel(params),
    queryFn: ({ signal }) => getProductionFunnel(params, { signal }),
  });
}

export function useCostPerTonne(params: ProductionPeriodParams, options?: QueryOptions<CostPerTonne>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.production.costPerTonne(params),
    queryFn: ({ signal }) => getCostPerTonne(params, { signal }),
  });
}

export interface CreateMaterialRecordVariables extends IdempotentVariables {
  body: CreateMaterialRecordRequest;
}

export function useCreateMaterialRecordMutation(options?: CommandOptions<MaterialRecord, CreateMaterialRecordVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createMaterialRecord(body, { idempotencyKey }),
    (queryClient) => invalidate(queryClient, queryKeys.production.all(), queryKeys.overview.all(), queryKeys.stockpiles.all(), queryKeys.productionPlans.all()),
    options,
  );
}
