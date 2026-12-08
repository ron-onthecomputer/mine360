import { z } from "zod";
import { Id, IsoDateTime, PageParams, PeriodParams } from "./common";
import { PersonRef } from "./attendance";
import { Role } from "./enums";
import { Permission } from "./permissions";

/* ------------------------------------------------------------------------------------------ */
/* People: attendance and employee performance (PM duty, docs/role-scope.md §1.2)               */
/* ------------------------------------------------------------------------------------------ */

/*
 * CONTRACT-PROPOSAL (CQ-42): GET /people/performance?from=&to=&section_id=
 * One row per employee for the period. Every figure is server-computed. Camera estimate and
 * measured output stay separate (INV-11); a figure that does not apply is null, never 0 (INV-10).
 */
export const PersonPerformance = z.object({
  employee: PersonRef,
  job: z.string(),
  section_ids: z.array(Id),
  shifts: z.number().int().nonnegative(),
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  absent: z.number().int().nonnegative(),
  leave: z.number().int().nonnegative(),
  unmarked: z.number().int().nonnegative(),
  /** Hours between clock-in and clock-out, summed (open days count until the last event). */
  hours_clocked: z.number().nonnegative(),
  clock_ins_outside_site: z.number().int().nonnegative(),
  deployments: z.number().int().nonnegative(),
  /** Accepted scoop cycles on machines this person operated (camera estimate; null = no camera). */
  cycles_accepted: z.number().int().nonnegative().nullable(),
  camera_estimate_t: z.number().nonnegative().nullable(),
  measured_t: z.number().nonnegative().nullable(),
  checklists_completed: z.number().int().nonnegative(),
  checklists_expected: z.number().int().nonnegative(),
  /** True when any figure comes from the simulated camera feed (INV-25). */
  simulated: z.boolean(),
});
export type PersonPerformance = z.infer<typeof PersonPerformance>;

export const PeoplePerformanceParams = PeriodParams.extend(PageParams.shape).extend({ section_id: Id.optional() });
export type PeoplePerformanceParams = z.infer<typeof PeoplePerformanceParams>;

/* ------------------------------------------------------------------------------------------ */
/* Settings: operating rules and role permissions (PM duty)                                    */
/* ------------------------------------------------------------------------------------------ */

/*
 * CONTRACT-PROPOSAL (CQ-43): GET /settings; PUT /settings/operating-rules; PUT /settings/roles/{role}.
 * The server enforces every rule and permission (INV-20). Stale `version` → 409 VERSION_CONFLICT
 * (CONTRACT-PROPOSAL error code).
 */
export const OperatingRules = z.object({
  /** Default for new releases (the supervisor may change it per release). */
  default_departure_alert_after_min: z.number().int().min(0).max(240),
  default_low_fuel_warning_margin_l: z.number().min(0).max(500),
  /** A pause longer than this makes a machine "delayed" on the dashboard (SCP-04). */
  pause_delay_after_min: z.number().int().min(5).max(480),
  /** A scoop cycle this much slower than normal counts as slow (CQ-38). */
  slow_cycle_threshold_pct: z.number().int().min(5).max(300),
  /** SCP-07: the Project Manager may record fuel issues (the Fuel Controller always may). */
  pm_may_record_fuel_issue: z.boolean(),
  // CONTRACT-PROPOSAL (CQ-68): E6 the site's base tonnes per litre of fuel (e.g. 3 t/L): prefills the
  // production plan's tonnes from its litres and flags days below it. Null = not set.
  baseline_t_per_l: z.number().positive().max(100).nullish(),
});
export type OperatingRules = z.infer<typeof OperatingRules>;

export const RolePermissions = z.object({
  role: Role,
  permissions: z.array(Permission),
  /** Permissions this role may be given or have removed here. */
  editable: z.array(Permission),
  /** Why some permissions are fixed (e.g. "Supervisors never issue fuel"). */
  locked_reasons: z.array(z.object({ permission: Permission, reason: z.string() })),
});
export type RolePermissions = z.infer<typeof RolePermissions>;

export const SiteSettings = z.object({
  operating_rules: OperatingRules,
  roles: z.array(RolePermissions),
  version: z.number().int().nonnegative(),
  updated_by_name: z.string().nullish(),
  updated_at: IsoDateTime.nullish(),
});
export type SiteSettings = z.infer<typeof SiteSettings>;

export const UpdateOperatingRulesRequest = OperatingRules.extend({ version: z.number().int().nonnegative() });
export type UpdateOperatingRulesRequest = z.infer<typeof UpdateOperatingRulesRequest>;

export const UpdateRolePermissionsRequest = z.object({
  permissions: z.array(Permission),
  version: z.number().int().nonnegative(),
});
export type UpdateRolePermissionsRequest = z.infer<typeof UpdateRolePermissionsRequest>;
