import type {
  ConfirmKitchenReceiptRequest,
  CreateKitchenItemRequest,
  CreateKitchenMealPlanRequest,
  CreateKitchenMovementRequest,
  KitchenDay,
  KitchenDayParams,
  KitchenItem,
  KitchenMealPlan,
  KitchenMovement,
  KitchenMovementListParams,
  Page,
  PageParams,
  RecordKitchenActualsRequest,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { confirmKitchenReceipt, createKitchenItem, createKitchenMovement, createMealPlan, getKitchenDay, issueMealPlan, listKitchenItems, listKitchenMovements, recordMealActuals } from "../endpoints/kitchen";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useKitchenItems(params?: PageParams, options?: QueryOptions<Page<KitchenItem>>) {
  return useQuery({ ...options, queryKey: queryKeys.kitchen.items(params), queryFn: ({ signal }) => listKitchenItems(params, { signal }) });
}

export function useKitchenMovements(params?: KitchenMovementListParams, options?: QueryOptions<Page<KitchenMovement>>) {
  return useQuery({ ...options, queryKey: queryKeys.kitchen.movements(params), queryFn: ({ signal }) => listKitchenMovements(params, { signal }) });
}

/** ADD-71: the day's expected crew and its meal plans. */
export function useKitchenDay(params: KitchenDayParams, options?: QueryOptions<KitchenDay>) {
  return useQuery({ ...options, queryKey: queryKeys.kitchen.day(params), queryFn: ({ signal }) => getKitchenDay(params, { signal }) });
}

/** Stock, movements and plans move together: every kitchen command refreshes the kitchen. */
const afterKitchen = (qc: Parameters<typeof invalidate>[0]) => invalidate(qc, queryKeys.kitchen.all());

export interface CreateKitchenItemVariables extends IdempotentVariables {
  body: CreateKitchenItemRequest;
}

export function useCreateKitchenItemMutation(options?: CommandOptions<KitchenItem, CreateKitchenItemVariables>) {
  return useCommand(({ body }, idempotencyKey) => createKitchenItem(body, { idempotencyKey }), afterKitchen, options);
}

export interface CreateKitchenMovementVariables extends IdempotentVariables {
  body: CreateKitchenMovementRequest;
}

export function useCreateKitchenMovementMutation(options?: CommandOptions<KitchenMovement, CreateKitchenMovementVariables>) {
  return useCommand(({ body }, idempotencyKey) => createKitchenMovement(body, { idempotencyKey }), afterKitchen, options);
}

export interface CreateMealPlanVariables extends IdempotentVariables {
  body: CreateKitchenMealPlanRequest;
}

export function useCreateMealPlanMutation(options?: CommandOptions<KitchenMealPlan, CreateMealPlanVariables>) {
  return useCommand(({ body }, idempotencyKey) => createMealPlan(body, { idempotencyKey }), afterKitchen, options);
}

export interface MealPlanVariables extends IdempotentVariables {
  mealPlanId: string;
}

export function useIssueMealPlanMutation(options?: CommandOptions<KitchenMealPlan, MealPlanVariables>) {
  return useCommand(({ mealPlanId }, idempotencyKey) => issueMealPlan(mealPlanId, { idempotencyKey }), afterKitchen, options);
}

export interface MealActualsVariables extends IdempotentVariables {
  mealPlanId: string;
  body: RecordKitchenActualsRequest;
}

export function useRecordMealActualsMutation(options?: CommandOptions<KitchenMealPlan, MealActualsVariables>) {
  return useCommand(({ mealPlanId, body }, idempotencyKey) => recordMealActuals(mealPlanId, body, { idempotencyKey }), afterKitchen, options);
}

export interface KitchenReceiptVariables extends IdempotentVariables {
  mealPlanId: string;
  body: ConfirmKitchenReceiptRequest;
}

export function useConfirmKitchenReceiptMutation(options?: CommandOptions<KitchenMealPlan, KitchenReceiptVariables>) {
  return useCommand(({ mealPlanId, body }, idempotencyKey) => confirmKitchenReceipt(mealPlanId, body, { idempotencyKey }), afterKitchen, options);
}
