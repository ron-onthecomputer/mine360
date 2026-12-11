import type {
  ChangeOperatorRequest,
  OperatorPeriod,
  CancelDeploymentRequest,
  DepartDeploymentRequest,
  Deployment,
  DeploymentEstimates,
  DeploymentEvent,
  DeploymentListParams,
  EndPauseRequest,
  FinishDeploymentRequest,
  FuelAddedRequest,
  Page,
  Pause,
  RecordMeasurementRequest,
  ReleaseDeploymentRequest,
  ReturnDeploymentRequest,
  StartPauseRequest,
  StartWorkRequest,
} from "@mine360/schemas";
import { type QueryClient, useQueries, useQuery } from "@tanstack/react-query";
import {
  cancelDeployment,
  changeOperator,
  listOperatorPeriods,
  departDeployment,
  endPause,
  finishDeployment,
  getDeployment,
  getDeploymentEstimates,
  getDeploymentTimeline,
  listDeployments,
  recordFuelAdded,
  recordMeasurement,
  releaseDeployment,
  returnDeployment,
  startPause,
  startWork,
} from "../endpoints/deployments";
import type { RequestOptions } from "../http";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useDeployments(params?: DeploymentListParams, options?: QueryOptions<Page<Deployment>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.deployments.list(params),
    queryFn: ({ signal }) => listDeployments(params, { signal }),
  });
}

export function useDeployment(deploymentId: string, options?: QueryOptions<Deployment>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.deployments.detail(deploymentId),
    queryFn: ({ signal }) => getDeployment(deploymentId, { signal }),
  });
}

export function useDeploymentTimeline(deploymentId: string, options?: QueryOptions<DeploymentEvent[]>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.deployments.timeline(deploymentId),
    queryFn: ({ signal }) => getDeploymentTimeline(deploymentId, { signal }),
  });
}

export function useDeploymentEstimates(deploymentId: string, options?: QueryOptions<DeploymentEstimates>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.deployments.estimates(deploymentId),
    queryFn: ({ signal }) => getDeploymentEstimates(deploymentId, { signal }),
  });
}

/**
 * Timelines of several deployments at once (tables of a day's deployments). Results come back in
 * the order of `deploymentIds`, keyed like useDeploymentTimeline so the cache is shared.
 */
export function useDeploymentTimelines(deploymentIds: readonly string[]) {
  return useQueries({
    queries: deploymentIds.map((id) => ({
      queryKey: queryKeys.deployments.timeline(id),
      queryFn: ({ signal }: { signal: AbortSignal }) => getDeploymentTimeline(id, { signal }),
    })),
  });
}

/** Server estimates of several deployments at once (INV-11: shown side by side, never merged). */
export function useDeploymentEstimatesList(deploymentIds: readonly string[]) {
  return useQueries({
    queries: deploymentIds.map((id) => ({
      queryKey: queryKeys.deployments.estimates(id),
      queryFn: ({ signal }: { signal: AbortSignal }) => getDeploymentEstimates(id, { signal }),
    })),
  });
}

/** After any lifecycle command: this deployment (with timeline and estimates), the lists, the overview. */
function afterLifecycleChange(queryClient: QueryClient, deploymentId: string, ...extra: (readonly unknown[])[]) {
  return invalidate(
    queryClient,
    queryKeys.deployments.detail(deploymentId),
    queryKeys.deployments.lists(),
    queryKeys.overview.all(),
    ...extra,
  );
}

export interface ReleaseDeploymentVariables extends IdempotentVariables {
  body: ReleaseDeploymentRequest;
}

/** Release books machines: 409 BOOKING_CONFLICT on double booking (INV-06). */
export function useReleaseDeploymentMutation(options?: CommandOptions<Deployment, ReleaseDeploymentVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => releaseDeployment(body, { idempotencyKey }),
    (queryClient, deployment) => {
      queryClient.setQueryData(queryKeys.deployments.detail(deployment.id), deployment);
      return invalidate(queryClient, queryKeys.deployments.lists(), queryKeys.equipment.lists(), queryKeys.overview.all());
    },
    options,
  );
}

export interface DeploymentCommandVariables<B> extends IdempotentVariables {
  deploymentId: string;
  body: B;
}

function useDeploymentCommand<B>(
  send: (deploymentId: string, body: B, options?: RequestOptions) => Promise<Deployment>,
  extraKeys: (readonly unknown[])[],
  options?: CommandOptions<Deployment, DeploymentCommandVariables<B>>,
) {
  return useCommand(
    ({ deploymentId, body }, idempotencyKey) => send(deploymentId, body, { idempotencyKey }),
    (queryClient, deployment, { deploymentId }) => {
      queryClient.setQueryData(queryKeys.deployments.detail(deploymentId), deployment);
      return afterLifecycleChange(queryClient, deploymentId, ...extraKeys);
    },
    options,
  );
}

/** ADD-76: the operator's change shows on the timeline and in the operator periods. */
export function useChangeOperatorMutation(options?: CommandOptions<Deployment, DeploymentCommandVariables<ChangeOperatorRequest>>) {
  return useCommand(
    ({ deploymentId, body }, idempotencyKey) => changeOperator(deploymentId, body, { idempotencyKey }),
    (queryClient, deployment, { deploymentId }) => {
      queryClient.setQueryData(queryKeys.deployments.detail(deploymentId), deployment);
      return afterLifecycleChange(queryClient, deploymentId, queryKeys.deployments.operators(deploymentId), queryKeys.crew.all());
    },
    options,
  );
}

export function useOperatorPeriods(deploymentId: string, options?: QueryOptions<OperatorPeriod[]>) {
  return useQuery({ ...options, queryKey: queryKeys.deployments.operators(deploymentId), queryFn: ({ signal }) => listOperatorPeriods(deploymentId, { signal }) });
}

/** Cancelling an undeparted release frees its bookings (INV-08). */
export function useCancelDeploymentMutation(
  options?: CommandOptions<Deployment, DeploymentCommandVariables<CancelDeploymentRequest>>,
) {
  return useDeploymentCommand(cancelDeployment, [queryKeys.equipment.lists()], options);
}

export function useDepartDeploymentMutation(
  options?: CommandOptions<Deployment, DeploymentCommandVariables<DepartDeploymentRequest>>,
) {
  return useDeploymentCommand(departDeployment, [], options);
}

export function useStartWorkMutation(options?: CommandOptions<Deployment, DeploymentCommandVariables<StartWorkRequest>>) {
  return useDeploymentCommand(startWork, [], options);
}

/** Refuels must reconcile with the fuel ledger (INV-18). */
export function useRecordFuelAddedMutation(
  options?: CommandOptions<Deployment, DeploymentCommandVariables<FuelAddedRequest>>,
) {
  return useDeploymentCommand(recordFuelAdded, [queryKeys.fuel.reconciliations()], options);
}

export function useFinishDeploymentMutation(
  options?: CommandOptions<Deployment, DeploymentCommandVariables<FinishDeploymentRequest>>,
) {
  return useDeploymentCommand(finishDeployment, [], options);
}

/** Output that was not yet available at the finish (ADD-08). */
export function useRecordMeasurementMutation(
  options?: CommandOptions<Deployment, DeploymentCommandVariables<RecordMeasurementRequest>>,
) {
  return useDeploymentCommand(recordMeasurement, [queryKeys.dashboard.all(), queryKeys.shiftClose.all()], options);
}

export function useReturnDeploymentMutation(
  options?: CommandOptions<Deployment, DeploymentCommandVariables<ReturnDeploymentRequest>>,
) {
  return useDeploymentCommand(returnDeployment, [queryKeys.equipment.lists()], options);
}

export function useStartPauseMutation(options?: CommandOptions<Pause, DeploymentCommandVariables<StartPauseRequest>>) {
  return useCommand(
    ({ deploymentId, body }, idempotencyKey) => startPause(deploymentId, body, { idempotencyKey }),
    (queryClient, _pause, { deploymentId }) => afterLifecycleChange(queryClient, deploymentId),
    options,
  );
}

export interface EndPauseVariables extends DeploymentCommandVariables<EndPauseRequest> {
  pauseId: string;
}

export function useEndPauseMutation(options?: CommandOptions<Pause, EndPauseVariables>) {
  return useCommand(
    ({ deploymentId, pauseId, body }, idempotencyKey) => endPause(deploymentId, pauseId, body, { idempotencyKey }),
    (queryClient, _pause, { deploymentId }) => afterLifecycleChange(queryClient, deploymentId),
    options,
  );
}
