import type { AddBudgetLineRequest, BudgetLineDecisionRequest, BudgetPlan, BudgetPlanListParams, CreateBudgetPlanRequest, Page } from "@mine360/schemas";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { addBudgetLine, createBudgetPlan, decideBudgetLine, listBudgetPlans } from "../endpoints/budget";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

/** ADD-38: plans overlapping the period, newest first. */
export function useBudgetPlans(params?: BudgetPlanListParams, options?: QueryOptions<Page<BudgetPlan>>) {
  return useQuery({ ...options, queryKey: queryKeys.budget.list(params), queryFn: ({ signal }) => listBudgetPlans(params, { signal }) });
}

/** A plan change can change what the next cash request finds, and the alerts. */
const afterBudgetChange = (queryClient: QueryClient) => invalidate(queryClient, queryKeys.budget.all(), queryKeys.notifications.all(), queryKeys.executive.all());

export interface CreateBudgetPlanVariables extends IdempotentVariables {
  body: CreateBudgetPlanRequest;
}

export function useCreateBudgetPlanMutation(options?: CommandOptions<BudgetPlan, CreateBudgetPlanVariables>) {
  return useCommand(({ body }, idempotencyKey) => createBudgetPlan(body, { idempotencyKey }), afterBudgetChange, options);
}

export interface AddBudgetLineVariables extends IdempotentVariables {
  planId: string;
  body: AddBudgetLineRequest;
}

export function useAddBudgetLineMutation(options?: CommandOptions<BudgetPlan, AddBudgetLineVariables>) {
  return useCommand(({ planId, body }, idempotencyKey) => addBudgetLine(planId, body, { idempotencyKey }), afterBudgetChange, options);
}

export interface DecideBudgetLineVariables extends IdempotentVariables {
  planId: string;
  lineId: string;
  body: BudgetLineDecisionRequest;
}

export function useDecideBudgetLineMutation(options?: CommandOptions<BudgetPlan, DecideBudgetLineVariables>) {
  return useCommand(
    ({ planId, lineId, body }, idempotencyKey) => decideBudgetLine(planId, lineId, body, { idempotencyKey }),
    afterBudgetChange,
    options,
  );
}
