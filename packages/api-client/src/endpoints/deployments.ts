import {
  Deployment,
  DeploymentEstimates,
  DeploymentEvent,
  Paginated,
  Pause,
  OperatorPeriod,
  type CancelDeploymentRequest,
  type ChangeOperatorRequest,
  type DepartDeploymentRequest,
  type DeploymentListParams,
  type EndPauseRequest,
  type FinishDeploymentRequest,
  type FuelAddedRequest,
  type RecordMeasurementRequest,
  type ReleaseDeploymentRequest,
  type ReturnDeploymentRequest,
  type StartPauseRequest,
  type StartWorkRequest,
} from "@mine360/schemas";
import { z } from "zod";
import { call, requestConfig, seg, type RequestOptions } from "../http";

const base = (deploymentId: string) => `/deployments/${seg(deploymentId)}`;

export function listDeployments(params?: DeploymentListParams, options?: RequestOptions) {
  return call("GET /deployments", Paginated(Deployment), { ...requestConfig(options), method: "get", url: "/deployments", params });
}

export function getDeployment(deploymentId: string, options?: RequestOptions) {
  return call("GET /deployments/{id}", Deployment, { ...requestConfig(options), method: "get", url: base(deploymentId) });
}

/** Release: books the machines and freezes the operating figures. 409 BOOKING_CONFLICT on double booking. */
export function releaseDeployment(body: ReleaseDeploymentRequest, options?: RequestOptions) {
  return call("POST /deployments", Deployment, { ...requestConfig(options), method: "post", url: "/deployments", data: body });
}

// CONTRACT-PROPOSAL: lifecycle command responses are not given; proposed = the updated Deployment.
function command<B>(endpoint: string, path: string) {
  return (deploymentId: string, body: B, options?: RequestOptions) =>
    call(endpoint, Deployment, {
      ...requestConfig(options),
      method: "post",
      url: `${base(deploymentId)}/${path}`,
      data: body,
    });
}

/** Only before departure; reason required (INV-08). */
export const cancelDeployment = command<CancelDeploymentRequest>("POST /deployments/{id}/cancel", "cancel");
/** ADD-76 (CQ-75): a new operator takes over; the original stays in the history. 409 BOOKING_CONFLICT when busy. */
export const changeOperator = command<ChangeOperatorRequest>("POST /deployments/{id}/operator-change", "operator-change");

/** ADD-76 (CQ-75): each operator's period, oldest first. */
export function listOperatorPeriods(deploymentId: string, options?: RequestOptions) {
  return call("GET /deployments/{id}/operators", z.array(OperatorPeriod), { ...requestConfig(options), method: "get", url: `${base(deploymentId)}/operators` });
}
export const departDeployment = command<DepartDeploymentRequest>("POST /deployments/{id}/depart", "depart");
/** 409/422 SEQUENCE_VIOLATION when work would start before departure (INV-07). */
export const startWork = command<StartWorkRequest>("POST /deployments/{id}/start", "start");
export const recordFuelAdded = command<FuelAddedRequest>("POST /deployments/{id}/fuel-added", "fuel-added");
/** MEASUREMENT_REQUIRED_OR_REASON when neither a measurement nor a reason is given (INV-10). */
export const finishDeployment = command<FinishDeploymentRequest>("POST /deployments/{id}/finish", "finish");
/** SEQUENCE_VIOLATION when return is before finish (INV-07). */
export const returnDeployment = command<ReturnDeploymentRequest>("POST /deployments/{id}/return", "return");

export function recordMeasurement(deploymentId: string, body: RecordMeasurementRequest, options?: RequestOptions) {
  return call("POST /deployments/{id}/measurement", Deployment, {
    ...requestConfig(options),
    method: "post",
    url: `${base(deploymentId)}/measurement`,
    data: body,
  });
}

export function startPause(deploymentId: string, body: StartPauseRequest, options?: RequestOptions) {
  return call("POST /deployments/{id}/pauses", Pause, {
    ...requestConfig(options),
    method: "post",
    url: `${base(deploymentId)}/pauses`,
    data: body,
  });
}

export function endPause(deploymentId: string, pauseId: string, body: EndPauseRequest, options?: RequestOptions) {
  return call("POST /deployments/{id}/pauses/{pid}/end", Pause, {
    ...requestConfig(options),
    method: "post",
    url: `${base(deploymentId)}/pauses/${seg(pauseId)}/end`,
    data: body,
  });
}

export function getDeploymentTimeline(deploymentId: string, options?: RequestOptions) {
  return call("GET /deployments/{id}/timeline", z.array(DeploymentEvent), {
    ...requestConfig(options),
    method: "get",
    url: `${base(deploymentId)}/timeline`,
  });
}

export function getDeploymentEstimates(deploymentId: string, options?: RequestOptions) {
  return call("GET /deployments/{id}/estimates", DeploymentEstimates, {
    ...requestConfig(options),
    method: "get",
    url: `${base(deploymentId)}/estimates`,
  });
}
