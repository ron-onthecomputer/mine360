import { z } from "zod";
import { Id, IsoDateTime, Latitude, Longitude, PageParams } from "./common";

export const CLOCK_KINDS = ["in", "out"] as const;
export const ClockKind = z.enum(CLOCK_KINDS);
export type ClockKind = z.infer<typeof ClockKind>;

export const CLOCK_METHODS = ["app", "supervisor"] as const;

/**
 * A clock-in or clock-out. "app" = the worker's own phone, with its location; "supervisor" = a Site
 * manager clocked the worker in or out (ADD-40): no location, shown as Manual (by <name>) (INV-02).
 */
// CONTRACT-PROPOSAL (CQ-66): lat, lon, accuracy_m and inside_site are null when a manager clocked the
// worker in; recorded_by_name names that manager.
export const ClockEvent = z.object({
  id: Id,
  employee_id: Id,
  kind: ClockKind,
  occurred_at: IsoDateTime,
  recorded_at: IsoDateTime,
  lat: Latitude.nullable(),
  lon: Longitude.nullable(),
  accuracy_m: z.number().nonnegative().nullable(),
  inside_site: z.boolean().nullable(),
  method: z.enum(CLOCK_METHODS),
  recorded_by_name: z.string().nullish(),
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
  // CONTRACT-PROPOSAL (CQ-66): ADD-41 the table's Clock out column: the last event when it is a clock-out.
  clock_out: ClockEvent.nullish(),
  // CONTRACT-PROPOSAL (CQ-66): ADD-41 the worker's job (operator, general hand…) for the Role column.
  job: z.string().nullish(),
  mismatch: z.string().nullish(),
});
export type Attendance = z.infer<typeof Attendance>;

/** PUT /shifts/{id}/attendance/{employee_id} */
export const UpdateAttendanceRequest = z.object({
  status: AttendanceStatus,
  reason: z.string().optional(),
});
export type UpdateAttendanceRequest = z.infer<typeof UpdateAttendanceRequest>;

/**
 * POST /clock-events. Self clock-in (the worker's phone, with location) is behind the
 * `employee_self_clock` feature flag, off by default (ADD-40). A Site manager clocks a worker in or
 * out with `employee_id` (and optionally the time they arrived); no location is sent then.
 */
// CONTRACT-PROPOSAL (CQ-66): employee_id and occurred_at; the location is optional for a manager.
export const CreateClockEventRequest = z
  .object({
    kind: ClockKind,
    lat: Latitude.optional(),
    lon: Longitude.optional(),
    accuracy_m: z.number().nonnegative().optional(),
    employee_id: Id.optional(),
    occurred_at: IsoDateTime.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.employee_id !== undefined) return;
    for (const field of ["lat", "lon", "accuracy_m"] as const) {
      if (value[field] === undefined) ctx.addIssue({ code: "custom", path: [field], message: "Your location is needed to clock in" });
    }
  });
export type CreateClockEventRequest = z.infer<typeof CreateClockEventRequest>;

/** POST /clock-events/batch: a Site manager clocks several workers in (or out) at once (ADD-41). */
// CONTRACT-PROPOSAL (CQ-66): all or nothing; a refused worker is reported as employee_ids[i].
export const CreateClockEventBatchRequest = z.object({
  kind: ClockKind,
  employee_ids: z.array(Id).min(1).max(200),
  occurred_at: IsoDateTime.optional(),
});
export type CreateClockEventBatchRequest = z.infer<typeof CreateClockEventBatchRequest>;

export const ClockEventBatch = z.object({ items: z.array(ClockEvent) });
export type ClockEventBatch = z.infer<typeof ClockEventBatch>;

/** GET /clock-events?employee_id=&from=&to= */
export const ClockEventListParams = PageParams.extend({
  employee_id: Id.optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
});
export type ClockEventListParams = z.infer<typeof ClockEventListParams>;
