import type {
  CreateOreGradingRequest,
  DailyPlan,
  DeploymentTaskPlan,
  OreGrading,
  OreGradingListParams,
  Page,
  ProductionPlanParams,
  ProductionPlanPeriod,
  SetDailyPlanRequest,
  SetTaskPlanRequest,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { createOreGrading, getProductionPlans, getTaskPlan, listOreGradings, setDailyPlan, setTaskPlan } from "../endpoints/planning";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useOreGradings(params?: OreGradingListParams, options?: QueryOptions<Page<OreGrading>>) {
  return useQuery({ ...options, queryKey: queryKeys.oreGradings.list(params), queryFn: ({ signal }) => listOreGradings(params, { signal }) });
}

export interface CreateOreGradingVariables extends IdempotentVariables {
  body: CreateOreGradingRequest;
}

/** ADD-43: a grading changes the plan's expected gold and opens release to that work area. */
export function useCreateOreGradingMutation(options?: CommandOptions<OreGrading, CreateOreGradingVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createOreGrading(body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.oreGradings.all(), queryKeys.productionPlans.all()),
    options,
  );
}

/** A period's daily plans and their sums (a week = the sum of its days). */
export function useProductionPlans(params: ProductionPlanParams, options?: QueryOptions<ProductionPlanPeriod>) {
  return useQuery({ ...options, queryKey: queryKeys.productionPlans.period(params), queryFn: ({ signal }) => getProductionPlans(params, { signal }) });
}

export interface SetDailyPlanVariables extends IdempotentVariables {
  date: string;
  body: SetDailyPlanRequest;
}

export function useSetDailyPlanMutation(options?: CommandOptions<DailyPlan, SetDailyPlanVariables>) {
  return useCommand(
    ({ date, body }, idempotencyKey) => setDailyPlan(date, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.productionPlans.all()),
    options,
  );
}

export function useTaskPlan(deploymentId: string, options?: QueryOptions<DeploymentTaskPlan>) {
  return useQuery({ ...options, queryKey: queryKeys.taskPlans.detail(deploymentId), queryFn: ({ signal }) => getTaskPlan(deploymentId, { signal }) });
}

export interface SetTaskPlanVariables extends IdempotentVariables {
  deploymentId: string;
  body: SetTaskPlanRequest;
}

/** ADD-48: the excavator's tasks; the operator's Today shows them. */
export function useSetTaskPlanMutation(options?: CommandOptions<DeploymentTaskPlan, SetTaskPlanVariables>) {
  return useCommand(
    ({ deploymentId, body }, idempotencyKey) => setTaskPlan(deploymentId, body, { idempotencyKey }),
    (qc, plan) => {
      qc.setQueryData(queryKeys.taskPlans.detail(plan.deployment_id), plan);
      return invalidate(qc, queryKeys.myDay.all());
    },
    options,
  );
}
