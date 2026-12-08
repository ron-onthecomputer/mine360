import {
  Equipment,
  Paginated,
  Stockpile,
  StockpileSummary,
  TripCount,
  WashPlantRun,
  type CreateStockpileRequest,
  type CreateTripCountRequest,
  type CreateWashPlantRunRequest,
  type PageParams,
  type SetCarryCapacityRequest,
  type StockpileSummaryParams,
  type TripCountListParams,
  type WashPlantRunListParams,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

// CONTRACT-PROPOSAL (CQ-69): Phase 5 of addons-4.md.
export function listStockpiles(params?: PageParams, options?: RequestOptions) {
  return call("GET /stockpiles", Paginated(Stockpile), { ...requestConfig(options), method: "get", url: "/stockpiles", params });
}

export function createStockpile(body: CreateStockpileRequest, options?: RequestOptions) {
  return call("POST /stockpiles", Stockpile, { ...requestConfig(options), method: "post", url: "/stockpiles", data: body });
}

export function archiveStockpile(pileId: string, options?: RequestOptions) {
  return call("POST /stockpiles/{id}/archive", Stockpile, { ...requestConfig(options), method: "post", url: `/stockpiles/${seg(pileId)}/archive` });
}

export function getStockpileSummary(params: StockpileSummaryParams, options?: RequestOptions) {
  return call("GET /stockpiles/summary", StockpileSummary, { ...requestConfig(options), method: "get", url: "/stockpiles/summary", params });
}

export function listTripCounts(params?: TripCountListParams, options?: RequestOptions) {
  return call("GET /trip-counts", Paginated(TripCount), { ...requestConfig(options), method: "get", url: "/trip-counts", params });
}

/** ADD-49: sent by the offline outbox (INV-22) with the tap's stored Idempotency-Key. */
export function createTripCount(body: CreateTripCountRequest, options?: RequestOptions) {
  return call("POST /trip-counts", TripCount, { ...requestConfig(options), method: "post", url: "/trip-counts", data: body });
}

export function listWashPlantRuns(params?: WashPlantRunListParams, options?: RequestOptions) {
  return call("GET /wash-plant-runs", Paginated(WashPlantRun), { ...requestConfig(options), method: "get", url: "/wash-plant-runs", params });
}

export function createWashPlantRun(body: CreateWashPlantRunRequest, options?: RequestOptions) {
  return call("POST /wash-plant-runs", WashPlantRun, { ...requestConfig(options), method: "post", url: "/wash-plant-runs", data: body });
}

/** ADD-50: a tipper's designed carry capacity. */
export function setCarryCapacity(equipmentId: string, body: SetCarryCapacityRequest, options?: RequestOptions) {
  return call("POST /equipment/{id}/carry-capacity", Equipment, {
    ...requestConfig(options),
    method: "post",
    url: `/equipment/${seg(equipmentId)}/carry-capacity`,
    data: body,
  });
}
