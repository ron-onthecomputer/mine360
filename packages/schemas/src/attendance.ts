import { z } from "zod";
import { Id, IsoDateTime, Latitude, Longitude, PageParams } from "./common";

export const CLOCK_KINDS = ["in", "out"] as const;
export const ClockKind = z.enum(CLOCK_KINDS);
export type ClockKind = z.infer<typeof ClockKind>;

export const ClockEvent = z.object({
  id: Id,
  employee_id: Id,
  kind: ClockKind,
  occurred_at: IsoDateTime,
  recorded_at: IsoDateTime,
  lat: Latitude,
  lon: Longitude,
  accuracy_m: z.number().nonnegative(),
  inside_site: z.boolean(),
  method: z.enum(["app", "supervisor"]),
});
export type ClockEvent = z.infer<typeof ClockEvent>;

export const ATTENDANCE_STATUSES = ["present", "absent", "late", "leave"] as const;
export const AttendanceStatus = z.enum(ATTENDANCE_STATUSES);
export type AttendanceStatus = z.infer<typeof AttendanceStatus>;

export const PersonRef = z.object({ id: Id, name: z.string() });
export type PersonRef = z.infer<typeof PersonRef>;

/**
 * One crew member on a shift. Self clock-in and the supervisor's mark are separate facts; a
 * mismatch between them is explained in `mismatch`.
 */
// CONTRACT-PROPOSAL: the list returns every crew member of the shift's sections, including people
// not marked yet: then status, marked_by_name and marked_at are null. See CONTRACT_QUESTIONS.md.
export const Attendance = z.object({
  employee: PersonRef,
  shift_id: Id,
  status: AttendanceStatus.nullable(),
  reason: z.string().nullish(),
  marked_by_name: z.string().nullish(),
  marked_at: IsoDateTime.nullish(),
  clock_in: ClockEvent.nullish(),
  mismatch: z.string().nullish(),
});
export type Attendance = z.infer<typeof Attendance>;

/** PUT /shifts/{id}/attendance/{employee_id} */
export const UpdateAttendanceRequest = z.object({
  status: AttendanceStatus,
  reason: z.string().optional(),
});
export type UpdateAttendanceRequest = z.infer<typeof UpdateAttendanceRequest>;

/** POST /clock-events */
export const CreateClockEventRequest = z.object({
  kind: ClockKind,
  lat: Latitude,
  lon: Longitude,
  accuracy_m: z.number().nonnegative(),
});
export type CreateClockEventRequest = z.infer<typeof CreateClockEventRequest>;

/** GET /clock-events?employee_id=&from=&to= */
export const ClockEventListParams = PageParams.extend({
  employee_id: Id.optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
});
export type ClockEventListParams = z.infer<typeof ClockEventListParams>;
