import {
  KitchenDay,
  KitchenItem,
  KitchenMealPlan,
  KitchenMovement,
  Paginated,
  type ConfirmKitchenReceiptRequest,
  type CreateKitchenItemRequest,
  type CreateKitchenMealPlanRequest,
  type CreateKitchenMovementRequest,
  type KitchenDayParams,
  type KitchenMovementListParams,
  type PageParams,
  type RecordKitchenActualsRequest,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

// CONTRACT-PROPOSAL (CQ-77): additions.md Phase 7, the kitchen (ADD-71, ADD-72).
export function listKitchenItems(params?: PageParams, options?: RequestOptions) {
  return call("GET /kitchen/items", Paginated(KitchenItem), { ...requestConfig(options), method: "get", url: "/kitchen/items", params });
}

export function createKitchenItem(body: CreateKitchenItemRequest, options?: RequestOptions) {
  return call("POST /kitchen/items", KitchenItem, { ...requestConfig(options), method: "post", url: "/kitchen/items", data: body });
}

export function listKitchenMovements(params?: KitchenMovementListParams, options?: RequestOptions) {
  return call("GET /kitchen/movements", Paginated(KitchenMovement), { ...requestConfig(options), method: "get", url: "/kitchen/movements", params });
}

export function createKitchenMovement(body: CreateKitchenMovementRequest, options?: RequestOptions) {
  return call("POST /kitchen/movements", KitchenMovement, { ...requestConfig(options), method: "post", url: "/kitchen/movements", data: body });
}

export function getKitchenDay(params: KitchenDayParams, options?: RequestOptions) {
  return call("GET /kitchen/day", KitchenDay, { ...requestConfig(options), method: "get", url: "/kitchen/day", params });
}

export function createMealPlan(body: CreateKitchenMealPlanRequest, options?: RequestOptions) {
  return call("POST /kitchen/meal-plans", KitchenMealPlan, { ...requestConfig(options), method: "post", url: "/kitchen/meal-plans", data: body });
}

export function issueMealPlan(id: string, options?: RequestOptions) {
  return call("POST /kitchen/meal-plans/{id}/issue", KitchenMealPlan, { ...requestConfig(options), method: "post", url: `/kitchen/meal-plans/${seg(id)}/issue` });
}

export function recordMealActuals(id: string, body: RecordKitchenActualsRequest, options?: RequestOptions) {
  return call("POST /kitchen/meal-plans/{id}/actuals", KitchenMealPlan, { ...requestConfig(options), method: "post", url: `/kitchen/meal-plans/${seg(id)}/actuals`, data: body });
}

/** additions.md §L (CQ-85): the kitchen confirms the issued ingredients arrived (the cook or a Site manager). */
export function confirmKitchenReceipt(id: string, body: ConfirmKitchenReceiptRequest, options?: RequestOptions) {
  return call("POST /kitchen/meal-plans/{id}/receive", KitchenMealPlan, { ...requestConfig(options), method: "post", url: `/kitchen/meal-plans/${seg(id)}/receive`, data: body });
}
