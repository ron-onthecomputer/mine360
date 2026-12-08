import { CreateClockEventBatchRequest, CreateClockEventRequest, CreateShiftRequest, SetShiftTargetsRequest, StartShiftRequest, UpdateAttendanceRequest, type ClockEvent, type ClockKind, type OnDutyRow, type Shift, type ShiftKind } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { harareDate, harareDayBounds } from "../clock";
import { assertSection, attendanceView, byNewest, canSeeSection, flagEnabled, insideSite, paginate, periodFilter, personName } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import { shiftIdFor } from "../seed";
import type { AuthedUser, MockDb, Person } from "../types";
import { harareClock } from "./deployments";

function findShift(db: MockDb, id: string): Shift {
  const shift = db.shifts.find((s) => s.id === id);
  if (!shift) throw notFound("Shift");
  return shift;
}

// ADD-10: the usual two 12-hour shifts. A night shift belongs to the date it starts.
const SHIFT_HOURS: Record<ShiftKind, [number, number]> = { day: [6, 18], night: [18, 30] };
// ADD-16: clocking in later than this after the shift start counts as late.
const LATE_GRACE_MS = 10 * 60_000;

export function shiftBounds(date: string, kind: ShiftKind): { starts_at: string; ends_at: string } {
  const midnight = Date.parse(harareDayBounds(date).from);
  const [start, end] = SHIFT_HOURS[kind];
  return { starts_at: new Date(midnight + start * 3_600_000).toISOString(), ends_at: new Date(midnight + end * 3_600_000).toISOString() };
}

/** A date's shift for day-based views: the day shift first. */
export function shiftOnDateOf(db: MockDb, date: string): Shift | null {
  const onDate = db.shifts.filter((s) => s.date === date);
  return onDate.find((s) => s.kind === "day") ?? onDate[0] ?? null;
}

/**
 * The shift running now; else today's day shift; else any shift dated today.
 * #40: a shift a supervisor started and has not ended runs, whatever its planned hours.
 */
export function currentShiftOf(db: MockDb, now: Date): Shift | null {
  const at = now.toISOString();
  const started = db.shiftHours
    .filter((h) => h.started_at !== null && h.started_at <= at && h.ended_at === null)
    .sort((a, b) => (b.started_at ?? "").localeCompare(a.started_at ?? ""))[0];
  const running = started ? db.shifts.find((s) => s.id === started.shift_id) : undefined;
  return running ?? db.shifts.find((s) => s.starts_at <= at && at < s.ends_at) ?? shiftOnDateOf(db, harareDate(now));
}

/** #40 (CQ-55): the shift with each section's actual hours. */
export function shiftView(db: MockDb, shift: Shift): Shift {
  const hours = db.shiftHours
    .filter((h) => h.shift_id === shift.id)
    .sort((a, b) => a.section_id.localeCompare(b.section_id))
    .map(({ shift_id: _shift, ...rest }) => rest);
  return { ...shift, section_hours: hours };
}

/** #40: lateness counts from the section's actual start, else from the planned start. */
export function sectionStartOf(db: MockDb, shift: Shift, sectionId: string | undefined): string {
  const row = db.shiftHours.find((h) => h.shift_id === shift.id && h.section_id === sectionId);
  return row?.started_at ?? shift.starts_at;
}

const minutesBetween = (from: string, to: string) => Math.floor((Date.parse(to) - Date.parse(from)) / 60_000);

/** A worker a manager may clock in: an employee of a section they can see. */
function crewMember(db: MockDb, user: AuthedUser, id: string, field: string): Person {
  const worker = db.people.find((p) => p.id === id);
  if (!worker) throw notFound("Employee");
  if (worker.role !== "employee") throw problem("VALIDATION_ERROR", "Only crew members are clocked in.", [{ field, message: "Not a crew member" }]);
  const section = worker.section_ids[0];
  if (section) assertSection(db, user, section);
  return worker;
}

/** A manager's clock time: now by default; not in the future, not more than 24 h ago. */
function checkClockTime(occurredAt: string | undefined, now: Date): string {
  if (occurredAt === undefined) return now.toISOString();
  const at = Date.parse(occurredAt);
  if (at > now.getTime() + 5 * 60_000) throw problem("VALIDATION_ERROR", "That time is in the future.", [{ field: "occurred_at", message: "Cannot be in the future" }]);
  if (at < now.getTime() - 24 * 3_600_000) throw problem("VALIDATION_ERROR", "Too long ago.", [{ field: "occurred_at", message: "More than 24 h ago" }]);
  return new Date(at).toISOString();
}

/** Why this clock event cannot be recorded (in after in, out without in, before the last event), else null. */
function clockRefusal(db: MockDb, worker: Person, kind: ClockKind, at: string, self: boolean): string | null {
  const last = db.clockEvents
    .filter((c) => c.employee_id === worker.id && harareDate(new Date(c.occurred_at)) === harareDate(new Date(at)))
    .sort(byNewest("occurred_at"))[0];
  const who = self ? "You" : worker.name;
  if (kind === "in" && last?.kind === "in") return `${who} clocked in at ${harareClock(last.occurred_at)} already.`;
  if (kind === "out" && last?.kind !== "in") return self ? "Clock in before clocking out." : `${worker.name} is not clocked in.`;
  if (last && at < last.occurred_at) {
    return `Cannot be before the ${last.kind === "in" ? "clock-in" : "clock-out"} at ${harareClock(last.occurred_at)}.`;
  }
  return null;
}

/**
 * Records a clock event. A clock-in during a shift marks the worker present, or late after the
 * grace period (ADD-16, ADD-40). Self clock-in never overrides a manager's mark; a manager clocking
 * someone in replaces an earlier absent or leave mark (they came after all).
 */
function recordClock(
  ctx: { db: () => MockDb; clock: () => Date; newId: (prefix: string) => string },
  user: AuthedUser,
  worker: Person,
  kind: ClockKind,
  at: string,
  location: { lat: number; lon: number; accuracy_m: number } | null,
): ClockEvent {
  const db = ctx.db();
  const event: ClockEvent = {
    id: ctx.newId("clk"),
    employee_id: worker.id,
    kind,
    occurred_at: at,
    recorded_at: ctx.clock().toISOString(),
    lat: location?.lat ?? null,
    lon: location?.lon ?? null,
    accuracy_m: location?.accuracy_m ?? null,
    inside_site: location ? insideSite(location.lat, location.lon) : null,
    method: location ? "app" : "supervisor",
    recorded_by_name: location ? null : user.person.name,
  };
  db.clockEvents.push(event);
  const shift = kind === "in" ? currentShiftOf(db, new Date(at)) : null;
  if (
    shift &&
    new Date(Date.parse(shift.starts_at) - 2 * 3_600_000).toISOString() <= at &&
    at < shift.ends_at &&
    worker.section_ids.some((s) => shift.section_ids.includes(s))
  ) {
    const index = db.attendance.findIndex((a) => a.shift_id === shift.id && a.employee_id === worker.id);
    const existing = index >= 0 ? db.attendance[index] : undefined;
    const replace = existing === undefined || (location === null && (existing.status === "absent" || existing.status === "leave"));
    if (replace) {
      const startsAt = sectionStartOf(db, shift, worker.section_ids.find((s) => shift.section_ids.includes(s)));
      const late = Date.parse(at) > Date.parse(startsAt) + LATE_GRACE_MS;
      const row = {
        employee_id: worker.id,
        shift_id: shift.id,
        status: late ? ("late" as const) : ("present" as const),
        reason: late ? `Clocked in ${minutesBetween(startsAt, at)} min after the ${harareClock(startsAt)} start` : null,
        marked_by_name: location ? "System (clock-in)" : user.person.name,
        marked_at: ctx.clock().toISOString(),
      };
      if (index >= 0) db.attendance[index] = row;
      else db.attendance.push(row);
    }
  }
  return event;
}

function findWorker(db: MockDb, id: string): Person {
  const person = db.people.find((p) => p.id === id);
  if (!person) throw notFound("Employee");
  return person;
}

export function shiftHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/shifts", { permission: ["shift.view", "attendance.mark"] }, ({ ctx, url }) => {
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const items = ctx.db().shifts
        .filter((s) => (from === null || s.date >= from) && (to === null || s.date < to))
        .sort(byNewest("date"))
        .map((s) => shiftView(ctx.db(), s));
      return ok(paginate(items, url));
    }),

    r.get("/shifts/:id", { permission: ["shift.view", "attendance.mark"] }, ({ ctx, params }) =>
      ok(shiftView(ctx.db(), findShift(ctx.db(), params.id ?? ""))),
    ),

    // #40: the supervisor records when the section's shift actually started (once).
    r.post("/shifts/:id/start", { permission: "shift.close" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const shift = findShift(db, params.id ?? "");
      const input = parseBody(StartShiftRequest, body);
      if (!shift.section_ids.includes(input.section_id)) {
        throw problem("VALIDATION_ERROR", "Not a section of this shift.", [{ field: "section_id", message: "Not in this shift" }]);
      }
      assertSection(db, user, input.section_id);
      const now = ctx.clock().getTime();
      const at = Date.parse(input.started_at);
      if (at > now + 5 * 60_000) throw problem("VALIDATION_ERROR", "That time is in the future.", [{ field: "started_at", message: "Cannot be in the future" }]);
      if (at < Date.parse(shift.starts_at) - 12 * 3_600_000) {
        throw problem("VALIDATION_ERROR", "Too early for this shift.", [{ field: "started_at", message: "More than 12 h before the planned start" }]);
      }
      let row = db.shiftHours.find((h) => h.shift_id === shift.id && h.section_id === input.section_id);
      if (row?.started_at) {
        throw problem("SEQUENCE_VIOLATION", `${row.started_by_name} already started this shift at ${harareClock(row.started_at)}.`, [
          { field: "started_at", message: "Already started" },
        ]);
      }
      if (!row) {
        row = { shift_id: shift.id, section_id: input.section_id, started_at: null, started_by_name: null, ended_at: null, ended_by_name: null };
        db.shiftHours.push(row);
      }
      row.started_at = new Date(at).toISOString();
      row.started_by_name = user.person.name;
      return ok(shiftView(db, shift));
    }),

    r.get("/sections", {}, ({ ctx, url }) =>
      ok(
        paginate(
          ctx.db().sections.map((s) => ({ id: s.id, name: s.name, supervisor_name: personName(ctx.db(), s.supervisor_id), supervisor_id: s.supervisor_id ?? null })),
          url,
        ),
      ),
    ),

    r.post("/shifts", { permission: "shift.plan" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateShiftRequest, body);
      const kind = input.kind ?? "day";
      const unknown = input.section_ids.findIndex((id) => !db.sections.some((s) => s.id === id));
      if (unknown >= 0) {
        throw problem("VALIDATION_ERROR", "Unknown section.", [{ field: `section_ids[${unknown}]`, message: "No such section" }]);
      }
      // ADD-15: a supervisor plans only their own sections.
      for (const id of input.section_ids) assertSection(db, user, id);
      const bounds = shiftBounds(input.date, kind);
      // #40: no fixed hours: the supervisor's planned start and finish, within the shift's date.
      if (input.starts_at || input.ends_at) {
        const day = harareDayBounds(input.date);
        bounds.starts_at = input.starts_at ? new Date(input.starts_at).toISOString() : bounds.starts_at;
        bounds.ends_at = input.ends_at ? new Date(input.ends_at).toISOString() : bounds.ends_at;
        if (!(day.from <= bounds.starts_at && bounds.starts_at < day.to)) {
          throw problem("VALIDATION_ERROR", "Start on the shift's date.", [{ field: "starts_at", message: "Must start on the shift's date" }]);
        }
        if (bounds.ends_at <= bounds.starts_at) throw problem("VALIDATION_ERROR", "Finish after the start.", [{ field: "ends_at", message: "Finish must be after the start" }]);
        if (Date.parse(bounds.ends_at) - Date.parse(bounds.starts_at) > 24 * 3_600_000) {
          throw problem("VALIDATION_ERROR", "A shift lasts at most 24 h.", [{ field: "ends_at", message: "At most 24 h after the start" }]);
        }
      }
      if (bounds.ends_at <= ctx.clock().toISOString()) {
        throw problem("VALIDATION_ERROR", "That shift has already ended.", [{ field: "date", message: "Cannot plan a shift that has ended" }]);
      }
      const existing = db.shifts.find((s) => s.date === input.date && s.kind === kind);
      if (existing) {
        // Another supervisor already planned this shift: add these sections to it.
        const added = input.section_ids.filter((id) => !existing.section_ids.includes(id));
        if (added.length === 0) throw problem("VALIDATION_ERROR", "This shift is already planned.", [{ field: "date", message: "Already planned" }]);
        existing.section_ids = [...existing.section_ids, ...added];
        if (input.notes) existing.notes = existing.notes ? `${existing.notes}\n${input.notes}` : input.notes;
        return created(shiftView(db, existing));
      }
      const shift: Shift = {
        id: kind === "day" ? shiftIdFor(input.date) : `${shiftIdFor(input.date)}_night`,
        date: input.date,
        kind,
        ...bounds,
        site_id: db.siteId,
        section_ids: [...new Set(input.section_ids)],
        target_t: null,
        section_targets: [],
        targets_set_by_name: null,
        targets_set_at: null,
        notes: input.notes ?? null,
        planned_by_name: user.person.name,
      };
      db.shifts.push(shift);
      return created(shiftView(db, shift));
    }),

    // ADD-17: the Project Manager's targets for the shift and each section.
    r.put("/shifts/:id/targets", { permission: "shift.target" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const shift = findShift(db, params.id ?? "");
      const input = parseBody(SetShiftTargetsRequest, body);
      if (shift.ends_at <= ctx.clock().toISOString()) throw problem("SEQUENCE_VIOLATION", "This shift has ended; its targets can no longer change.");
      const errors = input.section_targets.flatMap((t, i) =>
        shift.section_ids.includes(t.section_id) ? [] : [{ field: `section_targets[${i}].section_id`, message: "Not a section of this shift" }],
      );
      if (errors.length > 0) throw problem("VALIDATION_ERROR", "Check the section targets.", errors);
      shift.target_t = input.target_t ?? null;
      shift.section_targets = input.section_targets;
      shift.targets_set_by_name = user.person.name;
      shift.targets_set_at = ctx.clock().toISOString();
      return ok(shiftView(db, shift));
    }),

    // ADD-16: who is working, late, not in yet or finished. The supervisor's absent/leave mark wins.
    r.get("/shifts/:id/on-duty", { permission: "attendance.view" }, ({ ctx, params, user }) => {
      const db = ctx.db();
      const shift = findShift(db, params.id ?? "");
      const now = ctx.clock().toISOString();
      const from = new Date(Date.parse(shift.starts_at) - 2 * 3_600_000).toISOString();
      const to = new Date(Date.parse(shift.ends_at) + 2 * 3_600_000).toISOString();
      const crew = db.people
        .filter((p) => p.role === "employee" && p.section_ids.some((s) => shift.section_ids.includes(s) && canSeeSection(user, s)))
        .sort((a, b) => a.name.localeCompare(b.name));
      const rows: OnDutyRow[] = crew.map((worker) => {
        const mine = db.clockEvents
          .filter((c) => c.employee_id === worker.id && c.occurred_at >= from && c.occurred_at < to)
          .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
        const clockIn = mine.find((c) => c.kind === "in") ?? null;
        const lastEvent = mine.at(-1);
        const clockOut = lastEvent?.kind === "out" ? lastEvent : null;
        // #40: lateness counts from the section's actual start when recorded.
        const startsAt = sectionStartOf(db, shift, worker.section_ids.find((s) => shift.section_ids.includes(s)));
        const lateBy = clockIn && Date.parse(clockIn.occurred_at) > Date.parse(startsAt) + LATE_GRACE_MS ? minutesBetween(startsAt, clockIn.occurred_at) : null;
        const mark = db.attendance.find((a) => a.shift_id === shift.id && a.employee_id === worker.id)?.status;
        const status: OnDutyRow["status"] =
          mark === "absent" || mark === "leave"
            ? mark
            : clockOut
              ? "finished"
              : clockIn
                ? "working" // how late they came in is late_by_min
                : Date.parse(now) > Date.parse(startsAt) + LATE_GRACE_MS && now < shift.ends_at
                  ? "late" // the shift started and they are not in yet
                  : "not_clocked_in";
        return {
          employee: { id: worker.id, name: worker.name },
          section_id: worker.section_ids.find((s) => shift.section_ids.includes(s)) ?? null,
          job: worker.job,
          status,
          clock_in_at: clockIn?.occurred_at ?? null,
          clock_out_at: clockOut?.occurred_at ?? null,
          late_by_min: lateBy,
        };
      });
      return ok(rows);
    }),

    r.get("/shifts/:id/attendance", { permission: "attendance.view" }, ({ ctx, params, url, user }) => {
      const db = ctx.db();
      const shift = findShift(db, params.id ?? "");
      // Every employee of the shift's sections the user may see, marked or not (CONTRACT-PROPOSAL).
      const crew = db.people.filter(
        (p) =>
          p.role === "employee" &&
          p.section_ids.some((s) => shift.section_ids.includes(s) && canSeeSection(user, s)),
      );
      const items = crew
        .map((worker) => {
          const row = db.attendance.find((a) => a.shift_id === shift.id && a.employee_id === worker.id);
          return attendanceView(
            db,
            row ?? { employee_id: worker.id, shift_id: shift.id, status: null, reason: null, marked_by_name: null, marked_at: null },
          );
        })
        .sort((a, b) => a.employee.name.localeCompare(b.employee.name));
      return ok(paginate(items, url));
    }),

    // Attendance needs the server (INV-23); a supervisor can only mark their own sections.
    r.put("/shifts/:id/attendance/:employee_id", { permission: "attendance.mark" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const shift = findShift(db, params.id ?? "");
      const worker = findWorker(db, params.employee_id ?? "");
      const section = worker.section_ids[0];
      if (section) assertSection(db, user, section);
      const input = parseBody(UpdateAttendanceRequest, body);
      if (input.status !== "present" && !input.reason?.trim()) {
        throw problem("VALIDATION_ERROR", "Give a reason.", [{ field: "reason", message: "A reason is required" }]);
      }
      const row = {
        employee_id: worker.id,
        shift_id: shift.id,
        status: input.status,
        reason: input.reason?.trim() || null,
        marked_by_name: user.person.name,
        marked_at: ctx.clock().toISOString(),
      };
      const index = db.attendance.findIndex((a) => a.shift_id === shift.id && a.employee_id === worker.id);
      if (index >= 0) db.attendance[index] = row;
      else db.attendance.push(row);
      return ok(attendanceView(db, row));
    }),

    // ADD-40: a Site manager clocks a worker in or out (employee_id); self clock-in only when the
    // employee_self_clock flag is on. Needs the server (INV-23).
    r.post("/clock-events", { permission: ["clock.self", "attendance.mark"] }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateClockEventRequest, body);
      const now = ctx.clock();
      if (input.employee_id === undefined) {
        if (!user.permissions.includes("clock.self")) throw problem("VALIDATION_ERROR", "Choose who to clock in.", [{ field: "employee_id", message: "Required" }]);
        if (!flagEnabled(db, "employee_self_clock", db.tenantId)) throw problem("FORBIDDEN", "Your manager clocks you in and out.");
        const at = now.toISOString();
        const refusal = clockRefusal(db, user.person, input.kind, at, true);
        if (refusal) throw problem("SEQUENCE_VIOLATION", refusal);
        // Outside the boundary is still recorded; the manager sees the mismatch.
        const location = { lat: input.lat ?? 0, lon: input.lon ?? 0, accuracy_m: input.accuracy_m ?? 0 };
        return created(recordClock(ctx, user, user.person, input.kind, at, location));
      }
      if (!user.permissions.includes("attendance.mark")) throw problem("FORBIDDEN", "Only a Site manager clocks other people in.");
      const worker = crewMember(db, user, input.employee_id, "employee_id");
      const at = checkClockTime(input.occurred_at, now);
      const refusal = clockRefusal(db, worker, input.kind, at, false);
      if (refusal) throw problem("SEQUENCE_VIOLATION", refusal, [{ field: "occurred_at", message: refusal }]);
      return created(recordClock(ctx, user, worker, input.kind, at, null));
    }),

    // ADD-41: "Mark all present" clocks several workers in at once. All or nothing.
    r.post("/clock-events/batch", { permission: "attendance.mark" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateClockEventBatchRequest, body);
      const at = checkClockTime(input.occurred_at, ctx.clock());
      const workers = input.employee_ids.map((id, i) => crewMember(db, user, id, `employee_ids[${i}]`));
      const errors = workers.flatMap((worker, i) => {
        const refusal = clockRefusal(db, worker, input.kind, at, false);
        return refusal ? [{ field: `employee_ids[${i}]`, message: refusal }] : [];
      });
      if (errors.length > 0) throw problem("SEQUENCE_VIOLATION", `Nobody was clocked in. ${errors.map((e) => e.message).join(" ")}`, errors);
      const seen = new Set<string>();
      const items = workers.filter((w) => !seen.has(w.id) && seen.add(w.id)).map((worker) => recordClock(ctx, user, worker, input.kind, at, null));
      return created({ items });
    }),

    r.get("/clock-events", { permission: ["clock.self", "attendance.view"] }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const requested = url.searchParams.get("employee_id");
      const managesPeople = user.permissions.includes("attendance.view");
      let employeeIds: string[] | null = null;
      if (!managesPeople) {
        if (requested && requested !== user.person.id) throw problem("FORBIDDEN", "You can only see your own clock events.");
        employeeIds = [user.person.id];
      } else if (requested) {
        const worker = findWorker(db, requested);
        const section = worker.section_ids[0];
        if (section && worker.id !== user.person.id) assertSection(db, user, section);
        employeeIds = [requested];
      }
      const inPeriod = periodFilter(url);
      const items = db.clockEvents
        .filter((c) => employeeIds === null || employeeIds.includes(c.employee_id))
        .filter((c) => {
          if (employeeIds !== null) return true;
          const worker = db.people.find((p) => p.id === c.employee_id);
          return worker?.section_ids.some((s) => canSeeSection(user, s)) ?? false;
        })
        .filter((c) => inPeriod(c.occurred_at))
        .sort(byNewest("occurred_at"));
      return ok(paginate(items, url));
    }),
  ];
}
