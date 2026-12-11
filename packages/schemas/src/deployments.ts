import { z } from "zod";
import { Id, IsoDateTime, PageParams } from "./common";
import { DeploymentStatus, EstimateKind, MeasurementStatus, TimeSource } from "./enums";
import { OperatingProfile } from "./equipment";

export const EquipmentRef = z.object({ id: Id, code: z.string() });
export type EquipmentRef = z.infer<typeof EquipmentRef>;

export const Deployment = z.object({
  id: Id,
  shift_id: Id,
  section_id: Id,
  primary_equipment: EquipmentRef,
  operator: z.object({ id: Id, name: z.string() }),
  support_equipment: z.array(EquipmentRef.extend({ role: z.string() })),
  support_unavailable_reason: z.string().nullish(),
  status: DeploymentStatus,
  planned_start_at: IsoDateTime,
  planned_finish_at: IsoDateTime,
  one_way_distance_km: z.number().nonnegative(),
  planned_working_h: z.number().nonnegative(),
  planned_idle_h: z.number().nonnegative(),
  fuel_at_release_l: z.number().nonnegative(),
  fuel_check_method: z.string(),
  departure_alert_after_min: z.number().int().nonnegative(),
  low_fuel_warning_margin_l: z.number().nonnegative(),
  cancel_reason: z.string().nullish(),
  // CONTRACT-PROPOSAL (CQ-39): the work area the supervisor selected (a work_area geofence) and the
  // output the supervisor expects (t). The supervisor's figure is a plan, shown as "Expected (supervisor)"
  // beside the server's expected estimate — never merged with it (INV-11).
  work_area: z.object({ id: Id, name: z.string() }).nullish(),
  supervisor_expected_t: z.number().nonnegative().nullish(),
  /** Operating figures frozen at release (INV-05). Shift views show these, not current figures. */
  snapshot: OperatingProfile,
});
export type Deployment = z.infer<typeof Deployment>;

export const DEPLOYMENT_EVENT_KINDS = [
  "released",
  "departed",
  "work_started",
  "paused",
  "resumed",
  "fuel_added",
  "finished",
  "returned",
  "cancelled",
  // CONTRACT-PROPOSAL (CQ-75): ADD-76 the operator changed mid-shift; payload {from, to, reason}.
  "operator_changed",
] as const;
export const DeploymentEventKind = z.enum(DEPLOYMENT_EVENT_KINDS);
export type DeploymentEventKind = z.infer<typeof DeploymentEventKind>;

/** One lifecycle time with its own source (INV-01, INV-02). */
export const DeploymentEvent = z.object({
  id: Id,
  kind: DeploymentEventKind,
  occurred_at: IsoDateTime,
  recorded_at: IsoDateTime,
  source: TimeSource,
  reported_by_name: z.string().nullish(),
  camera_observation_id: Id.nullish(),
  payload: z.record(z.string(), z.unknown()),
});
export type DeploymentEvent = z.infer<typeof DeploymentEvent>;

/** Measured output; a missing measurement stays missing with a reason (INV-10). */
export const Measurement = z.object({
  status: MeasurementStatus,
  quantity: z.number().nonnegative().nullish(),
  unit: z.enum(["t", "m3"]).nullish(),
  method: z.string().nullish(),
  reason_if_missing: z.string().nullish(),
  measured_by_name: z.string().nullish(),
});
export type Measurement = z.infer<typeof Measurement>;

export const EstimateValue = z.object({
  kind: EstimateKind,
  value: z.number().nullable(),
  unit: z.string(),
  assumptions: z.array(z.string()),
  available: z.boolean(),
  // CONTRACT-PROPOSAL: true when the figure comes from the simulated camera feed, so the UI can
  // label it "Simulated – pilot pending" (INV-25). Absent/null = not simulated.
  simulated: z.boolean().nullish(),
});
export type EstimateValue = z.infer<typeof EstimateValue>;

/** Server-computed estimates; shown side by side, never merged (INV-11). */
export const DeploymentEstimates = z.object({
  fuel: z.object({
    travel_l: EstimateValue,
    working_l: EstimateValue,
    idle_l: EstimateValue,
    total_l: EstimateValue,
    remaining_after_return_l: EstimateValue,
    low_fuel_threshold_l: EstimateValue,
  }),
  output: z.object({
    expected_t: EstimateValue,
    camera_estimate_t: EstimateValue,
    gps_estimate: EstimateValue.nullish(),
    forecast_t: EstimateValue,
    measured_t: EstimateValue,
  }),
  scoops: z.object({
    expected: z.number().nullable(),
    accepted: z.number().nullable(),
  }),
});
export type DeploymentEstimates = z.infer<typeof DeploymentEstimates>;

/* ---------------------------------------------- requests ---------------------------------- */

/** POST /deployments (release). Double booking → 409 BOOKING_CONFLICT (INV-06). */
export const ReleaseDeploymentRequest = z.object({
  shift_id: Id,
  section_id: Id,
  primary_equipment_id: Id,
  operator_id: Id,
  support_equipment_ids: z.array(Id),
  support_unavailable_reason: z.string().optional(),
  planned_start_at: IsoDateTime,
  planned_finish_at: IsoDateTime,
  one_way_distance_km: z.number().nonnegative(),
  planned_working_h: z.number().nonnegative(),
  planned_idle_h: z.number().nonnegative(),
  fuel_at_release_l: z.number().nonnegative(),
  fuel_check_method: z.string().min(1),
  departure_alert_after_min: z.number().int().nonnegative(),
  low_fuel_warning_margin_l: z.number().nonnegative(),
  // CONTRACT-PROPOSAL (CQ-39)
  work_area_id: Id.optional(),
  expected_output_t: z.number().nonnegative().optional(),
});
export type ReleaseDeploymentRequest = z.infer<typeof ReleaseDeploymentRequest>;

/** POST /deployments/{id}/cancel — only before departure, reason required (INV-08). */
export const CancelDeploymentRequest = z.object({ reason: z.string().trim().min(1) });
export type CancelDeploymentRequest = z.infer<typeof CancelDeploymentRequest>;

/** POST /deployments/{id}/depart */
export const DepartDeploymentRequest = z.object({
  occurred_at: IsoDateTime,
  note: z.string().optional(),
});
export type DepartDeploymentRequest = z.infer<typeof DepartDeploymentRequest>;

/** POST /deployments/{id}/start and /return */
export const OccurredAtRequest = z.object({ occurred_at: IsoDateTime });

/**
 * ADD-76: POST /deployments/{id}/operator-change. The original operator and the handover time are
 * kept (an "operator_changed" event); the deployment's operator becomes the new one.
 */
// CONTRACT-PROPOSAL (CQ-75)
export const ChangeOperatorRequest = z.object({
  operator_id: Id,
  occurred_at: IsoDateTime,
  reason: z.string().trim().min(1).max(300),
});
export type ChangeOperatorRequest = z.infer<typeof ChangeOperatorRequest>;

/** ADD-76: GET /deployments/{id}/operators — each operator's period, oldest first; the last is open. */
// CONTRACT-PROPOSAL (CQ-75)
export const OperatorPeriod = z.object({
  operator: z.object({ id: Id, name: z.string() }),
  from: IsoDateTime,
  to: IsoDateTime.nullable(),
  /** Who recorded the change that started this period; null for the operator at release. */
  changed_by_name: z.string().nullable(),
  reason: z.string().nullable(),
});
export type OperatorPeriod = z.infer<typeof OperatorPeriod>;
export type OccurredAtRequest = z.infer<typeof OccurredAtRequest>;
export const StartWorkRequest = OccurredAtRequest;
export type StartWorkRequest = OccurredAtRequest;
export const ReturnDeploymentRequest = OccurredAtRequest;
export type ReturnDeploymentRequest = OccurredAtRequest;

/** POST /deployments/{id}/pauses — reason and engine state required (INV-12). */
export const StartPauseRequest = z.object({
  reason: z.string().trim().min(1),
  engine_running: z.boolean(),
  started_at: IsoDateTime,
});
export type StartPauseRequest = z.infer<typeof StartPauseRequest>;

/** POST /deployments/{id}/pauses/{pid}/end */
export const EndPauseRequest = z.object({ ended_at: IsoDateTime });
export type EndPauseRequest = z.infer<typeof EndPauseRequest>;

// CONTRACT-PROPOSAL: the contract has no Pause entity, but /pauses/{pid}/end needs the pause id.
// Proposed: POST /pauses and POST /pauses/{pid}/end both return this shape.
export const Pause = z.object({
  id: Id,
  deployment_id: Id,
  reason: z.string(),
  engine_running: z.boolean(),
  started_at: IsoDateTime,
  ended_at: IsoDateTime.nullable(),
});
export type Pause = z.infer<typeof Pause>;

/** POST /deployments/{id}/fuel-added */
export const FuelAddedRequest = z.object({
  litres: z.number().positive(),
  occurred_at: IsoDateTime,
  note: z.string(),
});
export type FuelAddedRequest = z.infer<typeof FuelAddedRequest>;

/**
 * Measurement sent with POST /deployments/{id}/finish. Either a measured quantity with unit and
 * method, or a status with a reason (INV-10; server code MEASUREMENT_REQUIRED_OR_REASON).
 */
export const MeasurementInput = z
  .object({
    status: MeasurementStatus,
    quantity: z.number().nonnegative().optional(),
    unit: z.enum(["t", "m3"]).optional(),
    method: z.string().trim().min(1).optional(),
    reason_if_missing: z.string().trim().min(1).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.status === "measured") {
      if (value.quantity === undefined) ctx.addIssue({ code: "custom", path: ["quantity"], message: "Enter the measured quantity" });
      if (value.unit === undefined) ctx.addIssue({ code: "custom", path: ["unit"], message: "Choose a unit" });
      if (value.method === undefined) ctx.addIssue({ code: "custom", path: ["method"], message: "Say how it was measured" });
    } else if (value.reason_if_missing === undefined) {
      ctx.addIssue({ code: "custom", path: ["reason_if_missing"], message: "Explain why there is no measurement" });
    }
  });
export type MeasurementInput = z.infer<typeof MeasurementInput>;

// CONTRACT-PROPOSAL (CQ-48): POST /deployments/{id}/measurement → Deployment. Fills an output that was
// "not yet available" at the finish, once; later changes are corrections (ADD-08, INV-21).
export const RecordMeasurementRequest = z.object({ measurement: MeasurementInput });
export type RecordMeasurementRequest = z.infer<typeof RecordMeasurementRequest>;

export const FinishDeploymentRequest = z.object({
  occurred_at: IsoDateTime,
  measurement: MeasurementInput,
});
export type FinishDeploymentRequest = z.infer<typeof FinishDeploymentRequest>;

/** GET /deployments?shift_id=&section_id=&status= */
export const DeploymentListParams = PageParams.extend({
  shift_id: Id.optional(),
  section_id: Id.optional(),
  status: DeploymentStatus.optional(),
});
export type DeploymentListParams = z.infer<typeof DeploymentListParams>;
