import {
  CleanProductionRecord,
  Paginated,
  WashPlantDay,
  WashPlantLimits,
  WashPlantSettings,
  WashPlantTarget,
  type CleanProductionListParams,
  type CleanProductionTimeRequest,
  type CreateCleanProductionRequest,
  type ExplainCleanProductionRequest,
  type HandOverCleanProductionRequest,
  type RecordCleanWeighingRequest,
  type SetWashPlantTargetRequest,
  type UpdateWashPlantSettingsRequest,
  type WashPlantDayParams,
  type WashPlantLimitsParams,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

// CONTRACT-PROPOSAL (CQ-74): additions.md Phase 4.
export function getWashPlantSettings(options?: RequestOptions) {
  return call("GET /wash-plant/settings", WashPlantSettings, { ...requestConfig(options), method: "get", url: "/wash-plant/settings" });
}

export function updateWashPlantSettings(body: UpdateWashPlantSettingsRequest, options?: RequestOptions) {
  return call("PUT /wash-plant/settings", WashPlantSettings, { ...requestConfig(options), method: "put", url: "/wash-plant/settings", data: body });
}

export function getWashPlantLimits(params: WashPlantLimitsParams, options?: RequestOptions) {
  return call("GET /wash-plant/limits", WashPlantLimits, { ...requestConfig(options), method: "get", url: "/wash-plant/limits", params });
}

export function getWashPlantDay(params: WashPlantDayParams, options?: RequestOptions) {
  return call("GET /wash-plant/day", WashPlantDay, { ...requestConfig(options), method: "get", url: "/wash-plant/day", params });
}

export function setWashPlantTarget(shiftId: string, body: SetWashPlantTargetRequest, options?: RequestOptions) {
  return call("PUT /wash-plant/targets/{shift_id}", WashPlantTarget, { ...requestConfig(options), method: "put", url: `/wash-plant/targets/${seg(shiftId)}`, data: body });
}

export function listCleanProduction(params?: CleanProductionListParams, options?: RequestOptions) {
  return call("GET /clean-production", Paginated(CleanProductionRecord), { ...requestConfig(options), method: "get", url: "/clean-production", params });
}

export function getCleanProduction(id: string, options?: RequestOptions) {
  return call("GET /clean-production/{id}", CleanProductionRecord, { ...requestConfig(options), method: "get", url: `/clean-production/${seg(id)}` });
}

export function createCleanProduction(body: CreateCleanProductionRequest, options?: RequestOptions) {
  return call("POST /clean-production", CleanProductionRecord, { ...requestConfig(options), method: "post", url: "/clean-production", data: body });
}

export function startCleanProduction(id: string, body: CleanProductionTimeRequest, options?: RequestOptions) {
  return call("POST /clean-production/{id}/start", CleanProductionRecord, { ...requestConfig(options), method: "post", url: `/clean-production/${seg(id)}/start`, data: body });
}

export function finishCleanProduction(id: string, body: CleanProductionTimeRequest, options?: RequestOptions) {
  return call("POST /clean-production/{id}/finish", CleanProductionRecord, { ...requestConfig(options), method: "post", url: `/clean-production/${seg(id)}/finish`, data: body });
}

export function recordCleanWeighing(id: string, body: RecordCleanWeighingRequest, options?: RequestOptions) {
  return call("POST /clean-production/{id}/weighings", CleanProductionRecord, { ...requestConfig(options), method: "post", url: `/clean-production/${seg(id)}/weighings`, data: body });
}

export function verifyCleanWeighing(id: string, weighingId: string, options?: RequestOptions) {
  return call("POST /clean-production/{id}/weighings/{weighing_id}/verify", CleanProductionRecord, {
    ...requestConfig(options),
    method: "post",
    url: `/clean-production/${seg(id)}/weighings/${seg(weighingId)}/verify`,
  });
}

export function explainCleanProduction(id: string, body: ExplainCleanProductionRequest, options?: RequestOptions) {
  return call("POST /clean-production/{id}/explanation", CleanProductionRecord, { ...requestConfig(options), method: "post", url: `/clean-production/${seg(id)}/explanation`, data: body });
}

export function handOverCleanProduction(id: string, body: HandOverCleanProductionRequest, options?: RequestOptions) {
  return call("POST /clean-production/{id}/handover", CleanProductionRecord, { ...requestConfig(options), method: "post", url: `/clean-production/${seg(id)}/handover`, data: body });
}
