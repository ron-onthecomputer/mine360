import type {
  CostEntry,
  CreateCostEntryRequest,
  CreateGoldSaleRequest,
  DatePeriodParams,
  FuelMachineParams,
  FuelMachineRow,
  GoldSale,
  PnlParams,
  ProfitAndLoss,
  ReportSummary,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { createCost, createGoldSale, getProfitAndLoss, getReportSummary, listCosts, listFuelMachines, listGoldSales } from "../endpoints/finance";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useFuelMachines(params?: FuelMachineParams, options?: QueryOptions<FuelMachineRow[]>) {
  return useQuery({ ...options, queryKey: queryKeys.fuel.machines(params), queryFn: ({ signal }) => listFuelMachines(params, { signal }) });
}

export function useCosts(params: DatePeriodParams, options?: QueryOptions<CostEntry[]>) {
  return useQuery({ ...options, queryKey: queryKeys.finance.costs(params), queryFn: ({ signal }) => listCosts(params, { signal }) });
}

export function useCreateCostMutation(options?: CommandOptions<CostEntry, IdempotentVariables & { body: CreateCostEntryRequest }>) {
  return useCommand(({ body }, idempotencyKey) => createCost(body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.finance.all()), options);
}

export function useGoldSales(params: DatePeriodParams, options?: QueryOptions<GoldSale[]>) {
  return useQuery({ ...options, queryKey: queryKeys.finance.sales(params), queryFn: ({ signal }) => listGoldSales(params, { signal }) });
}

export function useCreateGoldSaleMutation(options?: CommandOptions<GoldSale, IdempotentVariables & { body: CreateGoldSaleRequest }>) {
  return useCommand(({ body }, idempotencyKey) => createGoldSale(body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.finance.all()), options);
}

export function useProfitAndLoss(params: PnlParams, options?: QueryOptions<ProfitAndLoss>) {
  return useQuery({ ...options, queryKey: queryKeys.finance.pnl(params), queryFn: ({ signal }) => getProfitAndLoss(params, { signal }) });
}

export function useReportSummary(params: DatePeriodParams, options?: QueryOptions<ReportSummary>) {
  return useQuery({ ...options, queryKey: queryKeys.finance.summary(params), queryFn: ({ signal }) => getReportSummary(params, { signal }) });
}
