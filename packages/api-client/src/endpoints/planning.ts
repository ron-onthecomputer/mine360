import {
  DailyPlan,
  DeploymentTaskPlan,
  OreGrading,
  Paginated,
  ProductionPlanPeriod,
  type CreateOreGradingRequest,
  type OreGradingListParams,
  type ProductionPlanParams,
  type SetDailyPlanRequest,
  type SetTaskPlanRequest,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

// CONTRACT-PROPOSAL (CQ-68): Phase 4 of addons-4.md.
export function listOreGradings(params?: OreGradingListParams, options?: RequestOptions) {
  return call("GET /ore-gradings", Paginated(OreGrading), { ...requestConfig(options), method: "get", url: "/ore-gradings", params });
}

export function createOreGrading(body: CreateOreGradingRequest, options?: RequestOptions) {
  return call("POST /ore-gradings", OreGrading, { ...requestConfig(options), method: "post", url: "/ore-gradings", data: body });
}

export function getProductionPlans(params: ProductionPlanParams, options?: RequestOptions) {
  return call("GET /production-plans", ProductionPlanPeriod, { ...requestConfig(options), method: "get", url: "/production-plans", params });
}

/** Replaces the day's plan (until the day is over). Needs the server (INV-23). */
export function setDailyPlan(date: string, body: SetDailyPlanRequest, options?: RequestOptions) {
  return call("PUT /production-plans/{date}", DailyPlan, { ...requestConfig(options), method: "put", url: `/production-plans/${seg(date)}`, data: body });
}

export function getTaskPlan(deploymentId: string, options?: RequestOptions) {
  return call("GET /deployments/{id}/task-plan", DeploymentTaskPlan, { ...requestConfig(options), method: "get", url: `/deployments/${seg(deploymentId)}/task-plan` });
}

export function setTaskPlan(deploymentId: string, body: SetTaskPlanRequest, options?: RequestOptions) {
  return call("PUT /deployments/{id}/task-plan", DeploymentTaskPlan, {
    ...requestConfig(options),
    method: "put",
    url: `/deployments/${seg(deploymentId)}/task-plan`,
    data: body,
  });
}
