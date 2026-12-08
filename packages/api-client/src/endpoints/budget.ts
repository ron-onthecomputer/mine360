import {
  BudgetPlan,
  Paginated,
  type AddBudgetLineRequest,
  type BudgetLineDecisionRequest,
  type BudgetPlanListParams,
  type CreateBudgetPlanRequest,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

// CONTRACT-PROPOSAL (CQ-67): the weekly budget plan (ADD-38).
export function listBudgetPlans(params?: BudgetPlanListParams, options?: RequestOptions) {
  return call("GET /budget-plans", Paginated(BudgetPlan), { ...requestConfig(options), method: "get", url: "/budget-plans", params });
}

export function createBudgetPlan(body: CreateBudgetPlanRequest, options?: RequestOptions) {
  return call("POST /budget-plans", BudgetPlan, { ...requestConfig(options), method: "post", url: "/budget-plans", data: body });
}

export function addBudgetLine(planId: string, body: AddBudgetLineRequest, options?: RequestOptions) {
  return call("POST /budget-plans/{id}/lines", BudgetPlan, { ...requestConfig(options), method: "post", url: `/budget-plans/${seg(planId)}/lines`, data: body });
}

/** The Boss approves or rejects one line. Needs the server (INV-23). */
export function decideBudgetLine(planId: string, lineId: string, body: BudgetLineDecisionRequest, options?: RequestOptions) {
  return call("POST /budget-plans/{id}/lines/{line_id}/decision", BudgetPlan, {
    ...requestConfig(options),
    method: "post",
    url: `/budget-plans/${seg(planId)}/lines/${seg(lineId)}/decision`,
    data: body,
  });
}
