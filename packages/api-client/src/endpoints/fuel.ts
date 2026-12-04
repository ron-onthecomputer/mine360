import {
  FuelMovement,
  FuelReconRow,
  FuelTank,
  Paginated,
  type CreateFuelCountRequest,
  type CreateFuelMovementRequest,
  type FuelMovementListParams,
  type FuelReconciliationParams,
  type PageParams,
} from "@mine360/schemas";
import { call, requestConfig, type RequestOptions } from "../http";

export function listFuelTanks(params?: PageParams, options?: RequestOptions) {
  return call("GET /fuel/tanks", Paginated(FuelTank), { ...requestConfig(options), method: "get", url: "/fuel/tanks", params });
}

export function listFuelMovements(params?: FuelMovementListParams, options?: RequestOptions) {
  return call("GET /fuel/movements", Paginated(FuelMovement), {
    ...requestConfig(options),
    method: "get",
    url: "/fuel/movements",
    params,
  });
}

export function createFuelMovement(body: CreateFuelMovementRequest, options?: RequestOptions) {
  return call("POST /fuel/movements", FuelMovement, { ...requestConfig(options), method: "post", url: "/fuel/movements", data: body });
}

export function createFuelCount(body: CreateFuelCountRequest, options?: RequestOptions) {
  return call("POST /fuel/counts", FuelTank, { ...requestConfig(options), method: "post", url: "/fuel/counts", data: body });
}

/** Issued / field-recorded / estimated / sensor stay separate columns (INV-18). */
export function getFuelReconciliation(params?: FuelReconciliationParams, options?: RequestOptions) {
  return call("GET /fuel/reconciliation", Paginated(FuelReconRow), {
    ...requestConfig(options),
    method: "get",
    url: "/fuel/reconciliation",
    params,
  });
}
