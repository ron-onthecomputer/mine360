import { z } from "zod";
import { Id } from "../common";
import { ReleaseDeploymentRequest } from "../deployments";
import { formNumber, LocalDateTime } from "./shared";

/**
 * Release form (supervisor). Extends POST /deployments with local times and the tank capacity of
 * the chosen excavator (set by the form when the machine is picked) for the fuel check.
 */
export const ReleaseForm = ReleaseDeploymentRequest.extend({
  shift_id: Id.or(z.literal("")).refine(Boolean, "Choose a shift"),
  section_id: Id.or(z.literal("")).refine(Boolean, "Choose a section"),
  primary_equipment_id: Id.or(z.literal("")).refine(Boolean, "Choose the excavator"),
  operator_id: Id.or(z.literal("")).refine(Boolean, "Choose the operator"),
  support_equipment_ids: z.array(Id),
  support_unavailable_reason: z.string().trim().max(300).optional(),
  planned_start_at: LocalDateTime,
  planned_finish_at: LocalDateTime,
  one_way_distance_km: formNumber("Enter the one-way distance").pipe(z.number().min(0, "Cannot be negative").max(100, "Check the distance")),
  /** Planned finish − planned start, set by the form (never typed). Checked on planned_finish_at. */
  planned_working_h: z.number(),
  /** A slider from 0 to 4 h, 3 h unless the supervisor moves it. */
  planned_idle_h: z.number().min(0, "Cannot be negative").max(4, "At most 4 h"),
  fuel_at_release_l: formNumber("Enter the fuel in the tank").pipe(z.number().min(0, "Cannot be negative")),
  fuel_check_method: z.string().trim().min(1, "Say how the fuel was checked"),
  departure_alert_after_min: formNumber("Enter minutes").pipe(z.number().int("Whole minutes").min(0).max(240, "At most 240 min")),
  low_fuel_warning_margin_l: formNumber("Enter litres").pipe(z.number().min(0, "Cannot be negative")),
  // Role scope v2 §2.2: the supervisor selects the work area and records the expected output.
  work_area_id: z.string().min(1, "Choose the work area"),
  expected_output_t: formNumber("Enter the expected output").pipe(z.number().min(0, "Cannot be negative").max(100_000, "Check the tonnes")),
  /** Tank of the chosen excavator, from the register (not sent). */
  tank_capacity_l: z.number().nullable(),
}).superRefine((value, ctx) => {
  if (value.planned_finish_at && value.planned_start_at && value.planned_finish_at <= value.planned_start_at) {
    ctx.addIssue({ code: "custom", path: ["planned_finish_at"], message: "Finish must be after start" });
  }
  if (value.support_equipment_ids.length === 0 && !value.support_unavailable_reason?.trim()) {
    ctx.addIssue({
      code: "custom",
      path: ["support_unavailable_reason"],
      message: "No loader or truck chosen: explain why",
    });
  }
  if (value.primary_equipment_id && value.support_equipment_ids.includes(value.primary_equipment_id)) {
    ctx.addIssue({ code: "custom", path: ["support_equipment_ids"], message: "The excavator cannot also be a support machine" });
  }
  if (value.tank_capacity_l !== null && value.fuel_at_release_l > value.tank_capacity_l) {
    ctx.addIssue({
      code: "custom",
      path: ["fuel_at_release_l"],
      message: `More than the ${value.tank_capacity_l} L tank`,
    });
  }
  if (value.planned_working_h > 24) {
    ctx.addIssue({ code: "custom", path: ["planned_finish_at"], message: "Plan at most 24 h of work from the start" });
  }
});
export type ReleaseForm = z.infer<typeof ReleaseForm>;
