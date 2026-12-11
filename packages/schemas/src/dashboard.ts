import { z } from "zod";
import { Id, IsoDate, IsoDateTime, Money } from "./common";
import { EstimateValue } from "./deployments";
import { DeploymentStatus } from "./enums";

/*
 * CONTRACT-PROPOSAL (CQ-31): GET /dashboard?date=&forecast_hours=&section_id=
 *
 * The command dashboard (docs/role-scope.md §1.1, SCP-01…06). The Project Manager and Bosses use
 * it site-wide; a supervisor's home uses it with section_id (the server limits it to the caller's
 * sections, 403 SECTION_FORBIDDEN otherwise). Every figure is server-computed: the frontend does
 * no business calculation (claude.md §4). GET /overview stays as it is.
 */

export const AttentionSeverity = z.enum(["critical", "warning"]);
export type AttentionSeverity = z.infer<typeof AttentionSeverity>;

/** One problem in the "Needs attention" strip (SCP-01). Sorted critical first, then newest. */
export const AttentionItem = z.object({
  id: Id,
  severity: AttentionSeverity,
  /** e.g. "camera_offline", "late_departure", "low_fuel", "safety_stop", "cash_unexplained". */
  kind: z.string(),
  title: z.string(),
  detail: z.string(),
  /** Product-wide link to the evidence (same form as Notification.link, SCP-02). */
  link: z.string().nullish(),
  /** When the item comes from a notification, so it can be acknowledged. */
  notification_id: Id.nullish(),
  section_id: Id.nullish(),
  occurred_at: IsoDateTime,
});
export type AttentionItem = z.infer<typeof AttentionItem>;

/** Machine states on the dashboard: "delayed" and "broken" are distinct from idle and off (SCP-04). */
export const DASHBOARD_MACHINE_STATES = ["working", "idle", "travelling", "delayed", "broken", "off", "stale"] as const;
export const DashboardMachineState = z.enum(DASHBOARD_MACHINE_STATES);
export type DashboardMachineState = z.infer<typeof DashboardMachineState>;

export const DashboardMachine = z.object({
  equipment_id: Id,
  code: z.string(),
  category: z.string(),
  section_id: Id,
  state: DashboardMachineState,
  /** Why it is delayed / broken / stale, in words. */
  reason: z.string().nullish(),
  /** Today's deployment, if the machine was released (null = waiting to be released). */
  deployment_id: Id.nullish(),
  deployment_status: DeploymentStatus.nullish(),
  operator_name: z.string().nullish(),
});
export type DashboardMachine = z.infer<typeof DashboardMachine>;

/** Remaining fuel and the predicted refuel time of one working machine (SCP-05, estimates). */
export const DashboardFuelRow = z.object({
  deployment_id: Id,
  equipment_code: z.string(),
  remaining_l: EstimateValue,
  low_fuel_threshold_l: EstimateValue,
  /** Estimated time the machine reaches its low-fuel threshold; null when not estimable. */
  refuel_by_at: IsoDateTime.nullable(),
  refuel_assumptions: z.array(z.string()),
  low: z.boolean(),
});
export type DashboardFuelRow = z.infer<typeof DashboardFuelRow>;

// CONTRACT-PROPOSAL (CQ-54): one machine's output, the kinds side by side and never merged (INV-11, ADD-25).
export const DashboardOutputRow = z.object({
  deployment_id: Id,
  equipment_code: z.string(),
  status: DeploymentStatus,
  supervisor_expected_t: z.number().nonnegative().nullable(),
  expected_t: EstimateValue,
  camera_estimate_t: EstimateValue,
  measured_t: EstimateValue,
});
export type DashboardOutputRow = z.infer<typeof DashboardOutputRow>;

export const DashboardSummary = z.object({
  date: IsoDate,
  section_id: Id.nullish(),
  attention: z.array(AttentionItem),
  /** Expected, camera estimate and measured stay separate (INV-11); measured null until measured (INV-10). */
  production: z.object({
    target_t: z.number().nonnegative().nullable(),
    /** Sum of the supervisors' expected output at release (CQ-39); a plan, not an estimate. */
    supervisor_expected_t: z.number().nonnegative().nullable(),
    expected_t: EstimateValue,
    camera_estimate_t: EstimateValue,
    measured_t: EstimateValue,
    by_machine: z.array(DashboardOutputRow).optional(),
  }),
  /** Output forecast for the next `hours` (SCP-03). Shown only when available (INV-15). */
  forecast: z.object({
    // #2: up to 24 h; each machine is limited by its fuel, not by its planned finish.
    hours: z.number().int().min(1).max(24),
    output_t: EstimateValue,
  }),
  machines: z.object({
    counts: z.record(DashboardMachineState, z.number().int().nonnegative()),
    items: z.array(DashboardMachine),
  }),
  cameras: z.object({
    ok: z.number().int().nonnegative(),
    problem: z.number().int().nonnegative(),
    /** Accepted excavator cycles today (camera estimate, may be simulated — INV-25). */
    cycles_accepted: z.number().int().nonnegative(),
    cycles_needing_review: z.number().int().nonnegative(),
    simulated: z.boolean(),
  }),
  fuel: z.object({
    rows: z.array(DashboardFuelRow),
    requests_waiting: z.number().int().nonnegative(),
  }),
  attendance: z.object({
    expected: z.number().int().nonnegative(),
    present: z.number().int().nonnegative(),
    late: z.number().int().nonnegative(),
    absent: z.number().int().nonnegative(),
    leave: z.number().int().nonnegative(),
    unmarked: z.number().int().nonnegative(),
  }),
  /** Null for callers without cash.view. */
  cash: z
    .object({
      awaiting_approval_count: z.number().int().nonnegative(),
      awaiting_approval: Money,
      missing_receipts_count: z.number().int().nonnegative(),
      unexplained: Money,
    })
    .nullable(),
  requests_open: z.number().int().nonnegative(),
  problems_open: z.number().int().nonnegative(),
  // CONTRACT-PROPOSAL (CQ-73): ADD-65 deliveries recorded on site and not yet checked by a Site manager.
  deliveries_awaiting_receipt: z.number().int().nonnegative().nullish(),
  open_alerts: z.number().int().nonnegative(),
});
export type DashboardSummary = z.infer<typeof DashboardSummary>;

export const FORECAST_HOURS = [1, 2, 3, 4, 6, 8, 12, 24] as const;

export const DashboardParams = z.object({
  date: IsoDate.optional(),
  forecast_hours: z.number().int().min(1).max(24).optional(),
  section_id: Id.optional(),
});
export type DashboardParams = z.infer<typeof DashboardParams>;

// CONTRACT-PROPOSAL (CQ-60): GET /fuel/machines?section_id= (fuel.view; ADD-27). One machine's fuel
// today: issued (store ledger), received (confirmed by the supervisor), field-recorded (fuel-added
// events) and the estimate stay separate (INV-18).
export const FuelMachineRow = z.object({
  equipment_id: Id,
  equipment_code: z.string(),
  section_id: Id.nullable(),
  fuel_type: z.enum(["diesel", "petrol"]),
  tank_capacity_l: z.number(),
  issues_today: z.array(z.object({ litres: z.number(), occurred_at: IsoDateTime, recorded_by_name: z.string() })),
  issued_l: z.number(),
  received_l: z.number(),
  field_recorded_l: z.number(),
  remaining_l: EstimateValue.nullable(),
  next_refill_at: IsoDateTime.nullable(),
  refill_assumptions: z.array(z.string()),
});
export type FuelMachineRow = z.infer<typeof FuelMachineRow>;
export const FuelMachineParams = z.object({ section_id: Id.optional() });
export type FuelMachineParams = z.infer<typeof FuelMachineParams>;
