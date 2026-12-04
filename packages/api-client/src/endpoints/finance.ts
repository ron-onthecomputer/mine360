import {
  CostEntry,
  FuelMachineRow,
  GoldSale,
  ProfitAndLoss,
  ReportSummary,
  type CreateCostEntryRequest,
  type CreateGoldSaleRequest,
  type DatePeriodParams,
  type FuelMachineParams,
  type PnlParams,
} from "@mine360/schemas";
import { z } from "zod";
import { call, requestConfig, type RequestOptions } from "../http";

/** ADD-27: each machine's fuel today. */
export function listFuelMachines(params?: FuelMachineParams, options?: RequestOptions) {
  return call("GET /fuel/machines", z.array(FuelMachineRow), { ...requestConfig(options), method: "get", url: "/fuel/machines", params });
}

export function listCosts(params: DatePeriodParams, options?: RequestOptions) {
  return call("GET /costs", z.array(CostEntry), { ...requestConfig(options), method: "get", url: "/costs", params });
}

/** ADD-29: append-only; a wrong entry is corrected (INV-21). */
export function createCost(body: CreateCostEntryRequest, options?: RequestOptions) {
  return call("POST /costs", CostEntry, { ...requestConfig(options), method: "post", url: "/costs", data: body });
}

export function listGoldSales(params: DatePeriodParams, options?: RequestOptions) {
  return call("GET /gold-sales", z.array(GoldSale), { ...requestConfig(options), method: "get", url: "/gold-sales", params });
}

export function createGoldSale(body: CreateGoldSaleRequest, options?: RequestOptions) {
  return call("POST /gold-sales", GoldSale, { ...requestConfig(options), method: "post", url: "/gold-sales", data: body });
}

export function getProfitAndLoss(params: PnlParams, options?: RequestOptions) {
  return call("GET /reports/pnl", ProfitAndLoss, { ...requestConfig(options), method: "get", url: "/reports/pnl", params });
}

export function getReportSummary(params: DatePeriodParams, options?: RequestOptions) {
  return call("GET /reports/summary", ReportSummary, { ...requestConfig(options), method: "get", url: "/reports/summary", params });
}
