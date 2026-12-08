import { z } from "zod";
import { Id, IsoDate, IsoDateTime, PageParams } from "./common";
import { EquipmentRef, EstimateValue } from "./deployments";
import { Notification } from "./notifications";
import { TaskPlanItem } from "./planning";

/* ------------------------------------------------------------------------------------------ */
/* Pre-start inspections (supervisor)                                                          */
/* ------------------------------------------------------------------------------------------ */

/*
 * CONTRACT-PROPOSAL (CQ-34): GET|POST /inspections. The checklist items are fixed for the MVP
 * (the server validates the keys); a configurable checklist per category is a later step.
 */
export const PRESTART_ITEMS = [
  { key: "engine_oil", label: "Engine oil level" },
  { key: "hydraulics", label: "Hydraulic hoses and oil (no leaks)" },
  { key: "coolant", label: "Coolant level" },
  { key: "tracks_tyres", label: "Tracks or tyres" },
  { key: "bucket_teeth", label: "Bucket, teeth and pins" },
  { key: "lights_horn", label: "Lights, horn and reverse alarm" },
  { key: "fire_extinguisher", label: "Fire extinguisher present" },
  { key: "seat_belt", label: "Seat belt and mirrors" },
] as const;
export type PrestartItemKey = (typeof PRESTART_ITEMS)[number]["key"];
export const PrestartItemKey = z.enum(PRESTART_ITEMS.map((i) => i.key) as [PrestartItemKey, ...PrestartItemKey[]]);

export const InspectionItem = z.object({ key: PrestartItemKey, ok: z.boolean(), note: z.string().nullish() });
export type InspectionItem = z.infer<typeof InspectionItem>;

export const Inspection = z.object({
  id: Id,
  equipment: EquipmentRef,
  section_id: Id,
  inspected_by_name: z.string(),
  inspected_at: IsoDateTime,
  items: z.array(InspectionItem),
  result: z.enum(["pass", "defects"]),
  defects_note: z.string().nullish(),
});
export type Inspection = z.infer<typeof Inspection>;

export const CreateInspectionRequest = z.object({
  equipment_id: Id,
  section_id: Id,
  inspected_at: IsoDateTime,
  items: z.array(z.object({ key: PrestartItemKey, ok: z.boolean(), note: z.string().optional() })),
  defects_note: z.string().optional(),
});
export type CreateInspectionRequest = z.infer<typeof CreateInspectionRequest>;

export const InspectionListParams = PageParams.extend({
  section_id: Id.optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
});
export type InspectionListParams = z.infer<typeof InspectionListParams>;

/* ------------------------------------------------------------------------------------------ */
/* Employee checklists and assignment confirmation (SCP-12)                                    */
/* ------------------------------------------------------------------------------------------ */

// CONTRACT-PROPOSAL (CQ-35): POST /checklists; items are fixed for the MVP.
export const START_OF_SHIFT_ITEMS = [
  { key: "fit_for_work", label: "I am fit for work (rested, no alcohol)" },
  { key: "machine_walkaround", label: "I walked around my machine and saw no damage or leaks" },
  { key: "area_safe", label: "My work area is safe (no people in the swing area, stable ground)" },
  { key: "know_emergency", label: "I know the emergency stop and assembly point" },
] as const;
export const END_OF_SHIFT_ITEMS = [
  { key: "machine_parked", label: "Machine parked safely, bucket on the ground, engine off" },
  { key: "defects_reported", label: "Any defects or damage reported" },
  { key: "area_left_safe", label: "Work area left safe" },
] as const;
export const ChecklistKind = z.enum(["start_of_shift", "end_of_shift"]);
export type ChecklistKind = z.infer<typeof ChecklistKind>;

export const Checklist = z.object({
  id: Id,
  kind: ChecklistKind,
  shift_id: Id,
  deployment_id: Id.nullish(),
  completed_at: IsoDateTime,
  items: z.array(z.object({ key: z.string(), ok: z.boolean() })),
  /** Start of shift: the employee confirms their PPE is available. */
  ppe_ok: z.boolean().nullish(),
  /** What PPE is missing, when ppe_ok is false (raised to the supervisor). */
  ppe_missing: z.string().nullish(),
  /** End of shift: who the machine/work was handed over to. */
  handover_to_name: z.string().nullish(),
  note: z.string().nullish(),
});
export type Checklist = z.infer<typeof Checklist>;

export const CreateChecklistRequest = z.object({
  kind: ChecklistKind,
  shift_id: Id,
  deployment_id: Id.optional(),
  items: z.array(z.object({ key: z.string(), ok: z.boolean() })),
  ppe_ok: z.boolean().optional(),
  ppe_missing: z.string().optional(),
  handover_to_name: z.string().optional(),
  note: z.string().optional(),
});
export type CreateChecklistRequest = z.infer<typeof CreateChecklistRequest>;

// CONTRACT-PROPOSAL (CQ-35): POST /deployments/{id}/assignment-confirmation (employee, own deployment).
export const AssignmentConfirmation = z.object({
  deployment_id: Id,
  confirmed_at: IsoDateTime,
  confirmed_by_name: z.string(),
});
export type AssignmentConfirmation = z.infer<typeof AssignmentConfirmation>;

/* ------------------------------------------------------------------------------------------ */
/* My day (employee Today, docs/role-scope.md §3.1)                                            */
/* ------------------------------------------------------------------------------------------ */

/*
 * CONTRACT-PROPOSAL (CQ-35): GET /me/today. Everything the employee's Today screen needs that
 * the deployment does not carry: shift status, supervisor and work area, the day's tasks (the
 * server decides what is done), checklists, personal progress and alerts for my machine/section
 * only. Never includes finances or other people's records.
 */
// CONTRACT-PROPOSAL (CQ-56): #24 a worker's machine or job for the shift. "release" = from a release
// (the operator), "crew_list" = given by the supervisor on the crew list.
export const CrewAssignment = z.object({
  source: z.enum(["release", "crew_list"]),
  equipment: EquipmentRef.nullable(),
  task: z.string().nullable(),
  deployment_id: Id.nullable(),
  assigned_by_name: z.string(),
  assigned_at: IsoDateTime,
  confirmed_at: IsoDateTime.nullable(),
});
export type CrewAssignment = z.infer<typeof CrewAssignment>;

export const MyDay = z.object({
  date: z.iso.date(),
  shift_id: Id.nullable(),
  shift_status: z.enum(["no_shift", "not_clocked_in", "on_shift", "clocked_out"]),
  shift_start_at: IsoDateTime.nullable(),
  shift_finish_at: IsoDateTime.nullable(),
  deployment_id: Id.nullable(),
  supervisor_name: z.string().nullable(),
  work_area_name: z.string().nullable(),
  assignment_confirmed_at: IsoDateTime.nullable(),
  tasks: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      done: z.boolean(),
      // CONTRACT-PROPOSAL (CQ-57): #41 a task from the supervisor carries its id, who gave it and who ticked it.
      id: Id.nullish(),
      assigned_by_name: z.string().nullish(),
      done_at: IsoDateTime.nullish(),
      done_by_name: z.string().nullish(),
    }),
  ),
  checklists: z.object({
    start_of_shift: Checklist.nullable(),
    end_of_shift: Checklist.nullable(),
  }),
  /** Personal progress where it applies (operators with a scoop camera); estimates stay labelled. */
  progress: z
    .object({
      equipment_code: z.string(),
      cycles_accepted: z.number().int().nonnegative().nullable(),
      cycles_expected: z.number().int().nonnegative().nullable(),
      camera_estimate_t: EstimateValue,
      expected_t: EstimateValue,
      measured_t: EstimateValue,
    })
    .nullable(),
  alerts: z.array(Notification),
  // CONTRACT-PROPOSAL (CQ-56): #24 the machine or job from the crew list, for workers without a release.
  crew_assignment: CrewAssignment.nullish(),
  // CONTRACT-PROPOSAL (CQ-55): #40 when the section's shift actually started.
  shift_started_at: IsoDateTime.nullish(),
  // CONTRACT-PROPOSAL (CQ-66): ADD-40 whether the worker may clock themselves in (the
  // employee_self_clock feature flag). Off: the Site manager clocks them in and out.
  self_clock: z.boolean().nullish(),
  // CONTRACT-PROPOSAL (CQ-68): ADD-48 what my machine does when today (the excavator task plan).
  task_plan: z.array(TaskPlanItem).nullish(),
});
export type MyDay = z.infer<typeof MyDay>;

/* ------------------------------------------------------------------------------------------ */
/* Closing a section's shift (SCP-11)                                                          */
/* ------------------------------------------------------------------------------------------ */

export const ShiftCloseItem = z.object({
  kind: z.string(),
  message: z.string(),
  link: z.string().nullish(),
});
export type ShiftCloseItem = z.infer<typeof ShiftCloseItem>;

// CONTRACT-PROPOSAL (CQ-37): GET /shifts/{id}/close-check?section_id=
export const ShiftCloseCheck = z.object({
  shift_id: Id,
  section_id: Id,
  /** Must be cleared before closing (machines not back, attendance not marked…). */
  blockers: z.array(ShiftCloseItem),
  /** Worth looking at but do not block (open requests, measurement still to come…). */
  warnings: z.array(ShiftCloseItem),
  closed_at: IsoDateTime.nullable(),
  closed_by_name: z.string().nullable(),
  handover_note: z.string().nullable(),
  handover_to_name: z.string().nullable(),
  // CONTRACT-PROPOSAL (CQ-55): #40 the section's actual hours; ADD-20 who takes over and whether they accepted.
  started_at: IsoDateTime.nullish(),
  ended_at: IsoDateTime.nullish(),
  handover_to_id: Id.nullish(),
  handover_accepted_at: IsoDateTime.nullish(),
  handover_accepted_by_name: z.string().nullish(),
});
export type ShiftCloseCheck = z.infer<typeof ShiftCloseCheck>;

// CONTRACT-PROPOSAL (CQ-37): POST /shifts/{id}/close → ShiftCloseCheck; 409 SEQUENCE_VIOLATION
// while blockers remain (the blockers are listed in `detail`).
export const CloseShiftRequest = z.object({
  section_id: Id,
  handover_note: z.string().trim().min(1),
  handover_to_name: z.string().optional(),
  // CONTRACT-PROPOSAL (CQ-55): ADD-20 a named person (supervisor, PM or boss) accepts the handover;
  // #40 when the section's shift actually ended (default: now).
  handover_to_id: Id.optional(),
  ended_at: IsoDateTime.optional(),
});
export type CloseShiftRequest = z.infer<typeof CloseShiftRequest>;

// CONTRACT-PROPOSAL (CQ-55): POST /shifts/{id}/handover/accept → ShiftCloseCheck (ADD-20).
export const AcceptHandoverRequest = z.object({ section_id: Id });
export type AcceptHandoverRequest = z.infer<typeof AcceptHandoverRequest>;

// CONTRACT-PROPOSAL (CQ-55): GET /shift-closures?from=&to=&for_me=&pending= (ADD-20).
export const ShiftClosure = z.object({
  shift_id: Id,
  shift_date: IsoDate,
  shift_kind: z.enum(["day", "night"]),
  section_id: Id,
  started_at: IsoDateTime.nullable(),
  ended_at: IsoDateTime.nullable(),
  closed_at: IsoDateTime,
  closed_by_name: z.string(),
  handover_note: z.string(),
  handover_to_id: Id.nullable(),
  handover_to_name: z.string().nullable(),
  handover_accepted_at: IsoDateTime.nullable(),
  handover_accepted_by_name: z.string().nullable(),
  for_me: z.boolean(),
});
export type ShiftClosure = z.infer<typeof ShiftClosure>;
export const ShiftClosureParams = PageParams.extend({
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  for_me: z.boolean().optional(),
  pending: z.boolean().optional(),
});
export type ShiftClosureParams = z.infer<typeof ShiftClosureParams>;

export const ShiftCloseParams = z.object({ section_id: Id });
export type ShiftCloseParams = z.infer<typeof ShiftCloseParams>;
