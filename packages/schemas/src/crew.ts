import { z } from "zod";
import { AttendanceStatus, PersonRef } from "./attendance";
import { Id, IsoDateTime } from "./common";
import { Checklist, CrewAssignment } from "./field-work";

/* ------------------------------------------------------------------------------------------ */
/* Crew list (#24), crew tasks (#41) and the checklist view (ADD-18)                           */
/* ------------------------------------------------------------------------------------------ */

// CONTRACT-PROPOSAL (CQ-56): GET /shifts/{id}/crew?section_id=. Operators come from the release;
// everyone else gets a machine or a job on the crew list, which the supervisor confirms.
export const CrewRow = z.object({
  employee: PersonRef,
  job: z.string().nullable(),
  attendance_status: AttendanceStatus.nullable(),
  assignment: CrewAssignment.nullable(),
});
export type CrewRow = z.infer<typeof CrewRow>;

export const CrewList = z.object({
  shift_id: Id,
  section_id: Id,
  confirmed_at: IsoDateTime.nullable(),
  confirmed_by_name: z.string().nullable(),
  items: z.array(CrewRow),
});
export type CrewList = z.infer<typeof CrewList>;

// CONTRACT-PROPOSAL (CQ-56): PUT /shifts/{id}/crew/{employee_id} → CrewList. A machine, a job or
// both. A change clears the list's confirmation and the worker's tick.
export const AssignCrewRequest = z.object({
  section_id: Id,
  equipment_id: Id.nullish(),
  task: z.string().optional(),
});
export type AssignCrewRequest = z.infer<typeof AssignCrewRequest>;

// CONTRACT-PROPOSAL (CQ-56): POST /shifts/{id}/crew/confirm → CrewList (every present worker has
// a machine or a job); POST /shifts/{id}/crew/me/confirm → CrewAssignment (the worker's tick).
export const ConfirmCrewListRequest = z.object({ section_id: Id });
export type ConfirmCrewListRequest = z.infer<typeof ConfirmCrewListRequest>;

// CONTRACT-PROPOSAL (CQ-57): GET|POST /shifts/{id}/tasks, POST /tasks/{id}/done. The supervisor
// gives a task to one worker or the whole crew (no employee); the worker ticks it. No photo.
export const CREW_TASK_TIMINGS = ["untimed", "scheduled", "in_progress", "overdue", "done"] as const;
export const CrewTaskTiming = z.enum(CREW_TASK_TIMINGS);
export type CrewTaskTiming = z.infer<typeof CrewTaskTiming>;

export const CrewTask = z.object({
  id: Id,
  shift_id: Id,
  section_id: Id,
  employee: PersonRef.nullable(),
  title: z.string(),
  // CONTRACT-PROPOSAL (CQ-75): ADD-75 a timed task: where, on which machine, from when to when.
  // Untimed tasks keep working (all null). `timing` is the server's view at the time of the answer.
  location: z.string().nullable(),
  equipment: z.object({ id: Id, code: z.string() }).nullable(),
  starts_at: IsoDateTime.nullable(),
  ends_at: IsoDateTime.nullable(),
  timing: CrewTaskTiming,
  created_by_name: z.string(),
  created_at: IsoDateTime,
  done_at: IsoDateTime.nullable(),
  done_by_name: z.string().nullable(),
});
export type CrewTask = z.infer<typeof CrewTask>;

export const CreateCrewTaskRequest = z.object({
  section_id: Id,
  employee_id: Id.optional(),
  title: z.string().trim().min(1).max(200),
  // CONTRACT-PROPOSAL (CQ-75): ADD-75. Both times or neither; one worker's timed tasks never overlap.
  location: z.string().trim().max(120).optional(),
  equipment_id: Id.optional(),
  starts_at: IsoDateTime.optional(),
  ends_at: IsoDateTime.optional(),
});
export type CreateCrewTaskRequest = z.infer<typeof CreateCrewTaskRequest>;

export const CrewTaskParams = z.object({ section_id: Id.optional() });
export type CrewTaskParams = z.infer<typeof CrewTaskParams>;

// CONTRACT-PROPOSAL (CQ-58): GET /shifts/{id}/checklists?section_id= (ADD-18). Every crew member,
// their two checklists and every "No" in words.
export const ChecklistRow = z.object({
  employee: PersonRef,
  attendance_status: AttendanceStatus.nullable(),
  start_of_shift: Checklist.nullable(),
  end_of_shift: Checklist.nullable(),
  concerns: z.array(z.string()),
});
export type ChecklistRow = z.infer<typeof ChecklistRow>;

export const SectionParams = z.object({ section_id: Id });
export type SectionParams = z.infer<typeof SectionParams>;
