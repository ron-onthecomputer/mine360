import {
  Equipment,
  OperatingProfile,
  Paginated,
  Track,
  type CreateEquipmentRequest,
  type CreateOperatingProfileRequest,
  type EquipmentListParams,
  type EquipmentReportParams,
  type PageParams,
  type TrackParams,
} from "@mine360/schemas";
import { z } from "zod";
import { call, requestConfig, seg, type RequestOptions } from "../http";

export function listEquipment(params?: EquipmentListParams, options?: RequestOptions) {
  return call("GET /equipment", Paginated(Equipment), { ...requestConfig(options), method: "get", url: "/equipment", params });
}

/** ADD-23: register a new machine. */
export function createEquipment(body: CreateEquipmentRequest, options?: RequestOptions) {
  return call("POST /equipment", Equipment, { ...requestConfig(options), method: "post", url: "/equipment", data: body });
}

export function getEquipment(equipmentId: string, options?: RequestOptions) {
  return call("GET /equipment/{id}", Equipment, {
    ...requestConfig(options),
    method: "get",
    url: `/equipment/${seg(equipmentId)}`,
  });
}

export function listOperatingProfiles(equipmentId: string, params?: PageParams, options?: RequestOptions) {
  return call("GET /equipment/{id}/operating-profiles", Paginated(OperatingProfile), {
    ...requestConfig(options),
    method: "get",
    url: `/equipment/${seg(equipmentId)}/operating-profiles`,
    params,
  });
}

/** Rejects with TANK_MISMATCH when the tank differs from the register (INV-04). */
export function createOperatingProfile(equipmentId: string, body: CreateOperatingProfileRequest, options?: RequestOptions) {
  return call("POST /equipment/{id}/operating-profiles", OperatingProfile, {
    ...requestConfig(options),
    method: "post",
    url: `/equipment/${seg(equipmentId)}/operating-profiles`,
    data: body,
  });
}

export function getEquipmentTrack(equipmentId: string, params: TrackParams, options?: RequestOptions) {
  return call("GET /equipment/{id}/track", Track, {
    ...requestConfig(options),
    method: "get",
    url: `/equipment/${seg(equipmentId)}/track`,
    params,
  });
}

/** GET /reports/equipment?format=csv — the CSV file as a Blob. */
export function downloadEquipmentReport(params: EquipmentReportParams, options?: RequestOptions) {
  return call("GET /reports/equipment", z.instanceof(Blob), {
    ...requestConfig(options),
    method: "get",
    url: "/reports/equipment",
    params,
    responseType: "blob",
  });
}
