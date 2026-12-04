import type {
  CreateFuelCountRequest,
  CreateFuelMovementRequest,
  FuelMovement,
  FuelMovementListParams,
  FuelReconciliationParams,
  FuelReconRow,
  FuelTank,
  Page,
  PageParams,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFuelCount, createFuelMovement, getFuelReconciliation, listFuelMovements, listFuelTanks } from "../endpoints/fuel";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useFuelTanks(params?: PageParams, options?: QueryOptions<Page<FuelTank>>) {
  return useQuery({ ...options, queryKey: queryKeys.fuel.tanks(params), queryFn: ({ signal }) => listFuelTanks(params, { signal }) });
}

export function useFuelMovements(params?: FuelMovementListParams, options?: QueryOptions<Page<FuelMovement>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.fuel.movements(params),
    queryFn: ({ signal }) => listFuelMovements(params, { signal }),
  });
}

export function useFuelReconciliation(params?: FuelReconciliationParams, options?: QueryOptions<Page<FuelReconRow>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.fuel.reconciliation(params),
    queryFn: ({ signal }) => getFuelReconciliation(params, { signal }),
  });
}

export interface CreateFuelMovementVariables extends IdempotentVariables {
  body: CreateFuelMovementRequest;
}

export function useCreateFuelMovementMutation(options?: CommandOptions<FuelMovement, CreateFuelMovementVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createFuelMovement(body, { idempotencyKey }),
    (queryClient) =>
      invalidate(
        queryClient,
        queryKeys.fuel.movementLists(),
        queryKeys.fuel.tankLists(),
        queryKeys.fuel.reconciliations(),
        queryKeys.overview.all(),
      ),
    options,
  );
}

export interface CreateFuelCountVariables extends IdempotentVariables {
  body: CreateFuelCountRequest;
}

export function useCreateFuelCountMutation(options?: CommandOptions<FuelTank, CreateFuelCountVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createFuelCount(body, { idempotencyKey }),
    (queryClient) =>
      invalidate(queryClient, queryKeys.fuel.tankLists(), queryKeys.fuel.movementLists(), queryKeys.fuel.reconciliations()),
    options,
  );
}
