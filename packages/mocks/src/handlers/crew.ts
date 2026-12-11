import {
  AcceptHandoverRequest,
  AssignCrewRequest,
  ConfirmCrewListRequest,
  CreateCrewTaskRequest,
  END_OF_SHIFT_ITEMS,
  START_OF_SHIFT_ITEMS,
  type ChecklistRow,
  type CrewAssignment,
  type CrewList,
  type CrewTask,
  type ShiftClosure,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { isSiteWide } from "../auth";
import { assertSection, paginate } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { AuthedUser, CrewAssignmentRow, MockCrewTask, MockDb, Person } from "../types";
import { closeCheck } from "./operations";

const ACTIVE = ["released", "departed", "working", "paused", "finished"];
const LABEL = Object.fromEntries([...START_OF_SHIFT_ITEMS, ...END_OF_SHIFT_ITEMS].map((i) => [i.key, i.label])) as Record<string, string>;
const SHORT: Record<string, string> = {
  fit_for_work: "Fit for work",
  machine_walkaround: "Machine walk-around",
  area_safe: "Work area safe",
  know_emergency: "Knows the emergency stop and assembly point",
  machine_parked: "Machine parked safely",
  defects_reported: "Defects reported",
  area_left_safe: "Work area left safe",
};

function shiftSection(db: MockDb, user: AuthedUser, shiftId: string, sectionId: string) {
  const shift = db.shifts.find((s) => s.id === shiftId);
  if (!shift) throw notFound("Shift");
  if (!shift.section_ids.includes(sectionId)) throw problem("VALIDATION_ERROR", "Not a section of this shift.", [{ field: "section_id", message: "Not in this shift" }]);
  assertSection(db, user, sectionId);
  return shift;
}

const crewOf = (db: MockDb, sectionId: string): Person[] =>
  db.people.filter((p) => p.role === "employee" && !p.deleted && p.section_ids.includes(sectionId)).sort((a, b) => a.name.localeCompare(b.name));

function assignmentView(row: CrewAssignmentRow): CrewAssignment {
  return {
    source: "crew_list", equipment: row.equipment, task: row.task, deployment_id: null,
    assigned_by_name: row.assigned_by_name, assigned_at: row.assigned_at, confirmed_at: row.confirmed_at,
  };
}

/** #24: operators from the release (with their own tick), everyone else from the crew list. */
function crewList(db: MockDb, shiftId: string, sectionId: string): CrewList {
  const released = db.deployments.filter((d) => d.shift_id === shiftId && d.section_id === sectionId && d.status !== "cancelled");
  const confirmed = db.crewListConfirmations.find((c) => c.shift_id === shiftId && c.section_id === sectionId);
  return {
    shift_id: shiftId,
    section_id: sectionId,
    confirmed_at: confirmed?.confirmed_at ?? null,
    confirmed_by_name: confirmed?.confirmed_by_name ?? null,
    items: crewOf(db, sectionId).map((worker) => {
      const deployment = released.find((d) => d.operator.id === worker.id);
      const row = db.crewAssignments.find((a) => a.shift_id === shiftId && a.employee_id === worker.id);
      const assignment: CrewAssignment | null = deployment
        ? {
            source: "release", equipment: deployment.primary_equipment, task: "Operator", deployment_id: deployment.id,
            assigned_by_name: "Release", assigned_at: db.events.find((e) => e.deployment_id === deployment.id && e.kind === "released")?.recorded_at ?? deployment.planned_start_at,
            confirmed_at: db.assignmentConfirmations[deployment.id]?.confirmed_at ?? null,
          }
        : row
          ? assignmentView(row)
          : null;
      return {
        employee: { id: worker.id, name: worker.name },
        job: worker.job ?? null,
        attendance_status: db.attendance.find((a) => a.shift_id === shiftId && a.employee_id === worker.id)?.status ?? null,
        assignment,
      };
    }),
  };
}

/** ADD-75: a task's timing from the clock: untimed, scheduled, in progress, overdue or done. */
export function taskView(t: MockCrewTask, now: Date): CrewTask {
  const at = now.getTime();
  const timing: CrewTask["timing"] = t.done_at
    ? "done"
    : !t.starts_at || !t.ends_at
      ? "untimed"
      : at < Date.parse(t.starts_at)
        ? "scheduled"
        : at < Date.parse(t.ends_at)
          ? "in_progress"
          : "overdue";
  return { ...t, timing };
}

const taskVisibleTo = (t: MockCrewTask, person: Person) => person.section_ids.includes(t.section_id) && (t.employee === null || t.employee.id === person.id);

/** ADD-18: every "No" in words. */
function concernsOf(db: MockDb, shiftId: string, employeeId: string): string[] {
  const out: string[] = [];
  const start = db.checklists.find((c) => c.shift_id === shiftId && c.employee_id === employeeId && c.kind === "start_of_shift");
  const end = db.checklists.find((c) => c.shift_id === shiftId && c.employee_id === employeeId && c.kind === "end_of_shift");
  if (start?.ppe_ok === false) out.push(`PPE missing: ${start.ppe_missing ?? "not said"}`);
  for (const i of start?.items ?? []) if (!i.ok) out.push(`Start: ${SHORT[i.key] ?? LABEL[i.key] ?? i.key} — No`);
  for (const i of end?.items ?? []) if (!i.ok) out.push(`End: ${SHORT[i.key] ?? LABEL[i.key] ?? i.key} — No`);
  return out;
}

export function crewHandlers(r: Router): HttpHandler[] {
  return [
    /* ----------------------------------- handover (ADD-20) ----------------------------------- */
    r.post("/shifts/:id/handover/accept", { permission: "shift.view" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(AcceptHandoverRequest, body);
      if (!db.shifts.some((s) => s.id === params.id)) throw notFound("Shift");
      const closure = db.shiftClosures.find((c) => c.shift_id === params.id && c.section_id === input.section_id);
      if (!closure) throw problem("SEQUENCE_VIOLATION", "This shift has not been closed yet.");
      if (closure.accepted_at) throw problem("SEQUENCE_VIOLATION", `${closure.accepted_by_name} already accepted this handover.`);
      if (closure.handover_to_id) {
        if (closure.handover_to_id !== user.person.id) throw problem("FORBIDDEN", `Only ${closure.handover_to_name} accepts this handover.`);
      } else {
        if (user.person.role !== "site_manager") {
          throw problem("FORBIDDEN", "A Site manager accepts this handover.");
        }
        assertSection(db, user, input.section_id);
        if (closure.closed_by_name === user.person.name) throw problem("FORBIDDEN", "Someone else accepts your handover.");
      }
      closure.accepted_at = ctx.clock().toISOString();
      closure.accepted_by_name = user.person.name;
      return ok(closeCheck(db, closure.shift_id, input.section_id));
    }),

    r.get("/shift-closures", { permission: "shift.view" }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const forMe = url.searchParams.get("for_me") === "true";
      const pending = url.searchParams.get("pending") === "true";
      const items: ShiftClosure[] = db.shiftClosures
        .filter((c) => isSiteWide(user.person) || user.person.section_ids.includes(c.section_id) || c.handover_to_id === user.person.id)
        .filter((c) => (!forMe || c.handover_to_id === user.person.id) && (!pending || !c.accepted_at))
        .flatMap((c) => {
          const shift = db.shifts.find((s) => s.id === c.shift_id);
          if (!shift || (from && shift.date < from) || (to && shift.date >= to)) return [];
          const hours = db.shiftHours.find((h) => h.shift_id === c.shift_id && h.section_id === c.section_id);
          return [
            {
              shift_id: c.shift_id, shift_date: shift.date, shift_kind: shift.kind, section_id: c.section_id,
              started_at: hours?.started_at ?? null, ended_at: hours?.ended_at ?? null, closed_at: c.closed_at,
              closed_by_name: c.closed_by_name, handover_note: c.handover_note, handover_to_id: c.handover_to_id ?? null,
              handover_to_name: c.handover_to_name, handover_accepted_at: c.accepted_at ?? null,
              handover_accepted_by_name: c.accepted_by_name ?? null, for_me: c.handover_to_id === user.person.id,
            },
          ];
        })
        .sort((a, b) => b.closed_at.localeCompare(a.closed_at));
      return ok(paginate(items, url));
    }),

    /* ------------------------------------ crew list (#24) ------------------------------------ */
    r.get("/shifts/:id/crew", { permission: "attendance.view" }, ({ ctx, params, url, user }) => {
      const db = ctx.db();
      const sectionId = url.searchParams.get("section_id") ?? "";
      if (!sectionId) throw problem("VALIDATION_ERROR", "section_id is required.", [{ field: "section_id", message: "Required" }]);
      const shift = shiftSection(db, user, params.id ?? "", sectionId);
      return ok(crewList(db, shift.id, sectionId));
    }),

    r.post("/shifts/:id/crew/confirm", { permission: "attendance.mark" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(ConfirmCrewListRequest, body);
      const shift = shiftSection(db, user, params.id ?? "", input.section_id);
      const list = crewList(db, shift.id, input.section_id);
      const missing = list.items.filter((r) => (r.attendance_status === "present" || r.attendance_status === "late") && !r.assignment).map((r) => r.employee.name);
      if (missing.length > 0) throw problem("SEQUENCE_VIOLATION", `Give every present worker a machine or a job: ${missing.join(", ")}.`);
      if (!list.confirmed_at) {
        db.crewListConfirmations.push({ shift_id: shift.id, section_id: input.section_id, confirmed_by_name: user.person.name, confirmed_at: ctx.clock().toISOString() });
      }
      return ok(crewList(db, shift.id, input.section_id));
    }),

    r.post("/shifts/:id/crew/me/confirm", { permission: "checklist.self" }, ({ ctx, params, user }) => {
      const db = ctx.db();
      if (!db.shifts.some((s) => s.id === params.id)) throw notFound("Shift");
      const row = db.crewAssignments.find((a) => a.shift_id === params.id && a.employee_id === user.person.id);
      if (!row) throw problem("SEQUENCE_VIOLATION", "Your manager has not given you an assignment yet.");
      row.confirmed_at ??= ctx.clock().toISOString();
      return ok(assignmentView(row));
    }),

    r.put("/shifts/:id/crew/:employee_id", { permission: "attendance.mark" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(AssignCrewRequest, body);
      const shift = shiftSection(db, user, params.id ?? "", input.section_id);
      const worker = crewOf(db, input.section_id).find((w) => w.id === params.employee_id);
      if (!worker) throw notFound("Employee");
      const task = input.task?.trim() || null;
      if (!input.equipment_id && !task) throw problem("VALIDATION_ERROR", "Give a machine or a job.", [{ field: "task", message: "Give a machine or a job" }]);
      const released = db.deployments.filter((d) => d.shift_id === shift.id && ACTIVE.includes(d.status));
      const operating = released.find((d) => d.operator.id === worker.id);
      if (operating) throw problem("SEQUENCE_VIOLATION", `${worker.name} operates ${operating.primary_equipment.code} from the release; change it there.`);
      let machine: { id: string; code: string } | null = null;
      if (input.equipment_id) {
        const found = db.equipment.find((e) => e.id === input.equipment_id);
        if (!found) throw problem("VALIDATION_ERROR", "Choose a machine.", [{ field: "equipment_id", message: "Unknown machine" }]);
        const primary = released.find((d) => d.primary_equipment.id === found.id);
        if (primary) throw problem("VALIDATION_ERROR", "That machine has its operator.", [{ field: "equipment_id", message: `${found.code} is released with ${primary.operator.name}` }]);
        const taken = db.crewAssignments.find((a) => a.shift_id === shift.id && a.equipment?.id === found.id && a.employee_id !== worker.id);
        if (taken) {
          const holder = db.people.find((p) => p.id === taken.employee_id)?.name ?? "someone";
          throw problem("VALIDATION_ERROR", "That machine is taken.", [{ field: "equipment_id", message: `${found.code} is already given to ${holder}` }]);
        }
        machine = { id: found.id, code: found.code };
      }
      const now = ctx.clock().toISOString();
      let row = db.crewAssignments.find((a) => a.shift_id === shift.id && a.employee_id === worker.id);
      const changed = !row || row.equipment?.id !== machine?.id || row.task !== task;
      if (!row) {
        row = { shift_id: shift.id, employee_id: worker.id, section_id: input.section_id, equipment: null, task: null, assigned_by_name: "", assigned_at: now, confirmed_at: null };
        db.crewAssignments.push(row);
      }
      Object.assign(row, { section_id: input.section_id, equipment: machine, task, assigned_by_name: user.person.name, assigned_at: now });
      if (changed) {
        // The worker confirms the new assignment, and the supervisor confirms the list again.
        row.confirmed_at = null;
        db.crewListConfirmations = db.crewListConfirmations.filter((c) => !(c.shift_id === shift.id && c.section_id === input.section_id));
      }
      return ok(crewList(db, shift.id, input.section_id));
    }),

    /* ------------------------------------ crew tasks (#41) ----------------------------------- */
    r.get("/shifts/:id/tasks", { permission: ["task.assign", "attendance.view", "checklist.self"] }, ({ ctx, params, url, user }) => {
      const db = ctx.db();
      const shift = db.shifts.find((s) => s.id === params.id);
      if (!shift) throw notFound("Shift");
      const now = ctx.clock();
      const tasks = db.crewTasks
        .filter((t) => t.shift_id === shift.id)
        .sort((a, b) => (a.starts_at ?? a.created_at).localeCompare(b.starts_at ?? b.created_at) || a.created_at.localeCompare(b.created_at));
      if (user.person.role === "employee") return ok(tasks.filter((t) => taskVisibleTo(t, user.person)).map((t) => taskView(t, now)));
      const sectionId = url.searchParams.get("section_id");
      // ADD-75: site-wide roles may list every section's tasks ("Work happening now").
      if (!sectionId) {
        if (!isSiteWide(user.person)) throw problem("VALIDATION_ERROR", "Choose a section.", [{ field: "section_id", message: "Required" }]);
        return ok(tasks.map((t) => taskView(t, now)));
      }
      assertSection(db, user, sectionId);
      return ok(tasks.filter((t) => t.section_id === sectionId).map((t) => taskView(t, now)));
    }),

    r.post("/shifts/:id/tasks", { permission: "task.assign" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateCrewTaskRequest, body);
      const shift = shiftSection(db, user, params.id ?? "", input.section_id);
      const worker = input.employee_id ? crewOf(db, input.section_id).find((w) => w.id === input.employee_id) : undefined;
      if (input.employee_id && !worker) throw problem("VALIDATION_ERROR", "Choose someone in this section.", [{ field: "employee_id", message: "Not in this crew" }]);
      // ADD-75: both times or neither, the finish after the start.
      if (!!input.starts_at !== !!input.ends_at) {
        throw problem("VALIDATION_ERROR", "Give both times or neither.", [{ field: input.starts_at ? "ends_at" : "starts_at", message: "Give both the start and the finish, or neither" }]);
      }
      if (input.starts_at && input.ends_at && Date.parse(input.ends_at) <= Date.parse(input.starts_at)) {
        throw problem("VALIDATION_ERROR", "The finish is before the start.", [{ field: "ends_at", message: "Must be after the start" }]);
      }
      let equipment: { id: string; code: string } | null = null;
      if (input.equipment_id) {
        const found = db.equipment.find((e) => e.id === input.equipment_id);
        if (!found) throw problem("VALIDATION_ERROR", "Choose a machine.", [{ field: "equipment_id", message: "Unknown machine" }]);
        equipment = { id: found.id, code: found.code };
      }
      // ADD-75: one worker's timed tasks never overlap (each hour counts once).
      if (worker && input.starts_at && input.ends_at) {
        const from = Date.parse(input.starts_at);
        const to = Date.parse(input.ends_at);
        const clash = db.crewTasks.find(
          (t) => t.employee?.id === worker.id && t.starts_at && t.ends_at && !t.done_at && Date.parse(t.starts_at) < to && from < Date.parse(t.ends_at),
        );
        if (clash) throw problem("BOOKING_CONFLICT", `${worker.name} already has a task then.`, [{ field: "starts_at", message: `${worker.name} has "${clash.title}" at that time` }]);
      }
      const task: MockCrewTask = {
        id: ctx.newId("tsk"), shift_id: shift.id, section_id: input.section_id,
        employee: worker ? { id: worker.id, name: worker.name } : null, title: input.title.trim(),
        location: input.location?.trim() || null, equipment,
        starts_at: input.starts_at ? new Date(input.starts_at).toISOString() : null,
        ends_at: input.ends_at ? new Date(input.ends_at).toISOString() : null,
        created_by_name: user.person.name, created_at: ctx.clock().toISOString(), done_at: null, done_by_name: null,
      };
      db.crewTasks.push(task);
      return created(taskView(task, ctx.clock()));
    }),

    r.post("/tasks/:id/done", { permission: "checklist.self" }, ({ ctx, params, user }) => {
      const db = ctx.db();
      const task = db.crewTasks.find((t) => t.id === params.id);
      if (!task) throw notFound("Task");
      if (task.employee && task.employee.id !== user.person.id) throw problem("FORBIDDEN", `This task is for ${task.employee.name}.`);
      if (!task.employee && !user.person.section_ids.includes(task.section_id)) throw problem("FORBIDDEN", "This task is for another section's crew.");
      if (task.done_at) throw problem("SEQUENCE_VIOLATION", `${task.done_by_name} already ticked this task.`);
      task.done_at = ctx.clock().toISOString();
      task.done_by_name = user.person.name;
      return ok(taskView(task, ctx.clock()));
    }),

    /* ---------------------------------- checklists (ADD-18) ---------------------------------- */
    r.get("/shifts/:id/checklists", { permission: "attendance.view" }, ({ ctx, params, url, user }) => {
      const db = ctx.db();
      const sectionId = url.searchParams.get("section_id") ?? "";
      if (!sectionId) throw problem("VALIDATION_ERROR", "section_id is required.", [{ field: "section_id", message: "Required" }]);
      const shift = shiftSection(db, user, params.id ?? "", sectionId);
      const pick = (employeeId: string, kind: "start_of_shift" | "end_of_shift") => {
        const row = db.checklists.find((c) => c.shift_id === shift.id && c.employee_id === employeeId && c.kind === kind);
        if (!row) return null;
        const { employee_id: _employee, ...rest } = row;
        return rest;
      };
      const rows: ChecklistRow[] = crewOf(db, sectionId).map((w) => ({
        employee: { id: w.id, name: w.name },
        attendance_status: db.attendance.find((a) => a.shift_id === shift.id && a.employee_id === w.id)?.status ?? null,
        start_of_shift: pick(w.id, "start_of_shift"),
        end_of_shift: pick(w.id, "end_of_shift"),
        concerns: concernsOf(db, shift.id, w.id),
      }));
      return ok(rows);
    }),
  ];
}
