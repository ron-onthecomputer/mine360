/**
 * Role scope v2 endpoints (docs/role-scope.md). All CONTRACT-PROPOSAL (CQ-31…38).
 * Scope rules: site-wide roles see everything, supervisors their sections, employees their own
 * records (403 SECTION_FORBIDDEN / FORBIDDEN otherwise, INV-20).
 */
import {
  CloseShiftRequest,
  CreateChecklistRequest,
  CreateFuelRequestRequest,
  CreateInspectionRequest,
  CreateShiftRequestRequest,
  DashboardParams,
  AcknowledgeSafetyRulesRequest,
  END_OF_SHIFT_ITEMS,
  UpdateSafetyRulesRequest,
  type SafetyRules,
  EscalateShiftRequestRequest,
  FuelReceivedRequest,
  FuelRequestDecisionRequest,
  PRESTART_ITEMS,
  RecordProblemLossRequest,
  ResolveProblemReportRequest,
  PERMISSIONS,
  ROLES,
  Role,
  UpdateOperatingRulesRequest,
  UpdateRolePermissionsRequest,
  type Permission,
  type PersonPerformance,
  type SiteSettings,
  isPositiveMoney,
  ShiftRequestDecisionRequest,
  START_OF_SHIFT_ITEMS,
  type Inspection,
  type MyDay,
  type ProblemReport,
  type ShiftCloseCheck,
  type ShiftCloseItem,
  type ShiftRequest,
  type ShiftRequestKind,
  type BudgetCategory,
} from "@mine360/schemas";
import { moneyCheck } from "../fuel-pricing";
import type { HttpHandler } from "msw/http";
import { isSiteWide } from "../auth";
import { flagEnabled, periodFilter, periodOrToday } from "../helpers";
import { addMinutes, harareDate, harareDayBounds } from "../clock";
import { computeDashboard } from "../dashboard";
import { harareClock } from "./deployments";
import { currentShiftOf } from "./shifts";
import type { MockCrewTask } from "../types";

/** ADD-75: "Grease the bucket pins (12:00–12:30, North pit, EX 01)"; an untimed task is just its title. */
export function taskLabel(t: MockCrewTask): string {
  const parts = [t.starts_at && t.ends_at ? `${harareClock(t.starts_at)}–${harareClock(t.ends_at)}` : null, t.location, t.equipment?.code].filter(Boolean);
  return parts.length > 0 ? `${t.title} (${parts.join(", ")})` : t.title;
}
import { computeEstimates } from "../estimates";
import { assertSection, byNewest, canSeeDeployment, canSeeSection, paginate, personName } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import { openCashRequest } from "../budget";
import { fuelPlanCheck } from "../planning";
import type { AuthedUser, FuelRequestRow, MockContext, MockDb, ShiftRequestRow } from "../types";

const ACTIVE = ["released", "departed", "working", "paused", "finished"];

/** ADD-39: the budget category of a crew request's money. */
const REQUEST_BUDGET_CATEGORY: Record<ShiftRequestKind, BudgetCategory> = {
  food: "food", ppe: "ppe", tools: "parts", equipment: "parts", assistance: "other", other: "other",
};

function notify(ctx: MockContext, kind: string, severity: "info" | "warning" | "critical", title: string, body: string, link: string | null) {
  ctx.db().notifications.unshift({ id: ctx.newId("ntf"), kind, title, body, severity, link, created_at: ctx.clock().toISOString(), acked_at: null });
}

function shiftRequestView(row: ShiftRequestRow, user: AuthedUser): ShiftRequest {
  const { requested_by_id, ...rest } = row;
  return { ...rest, mine: requested_by_id === user.person.id };
}

function problemReportView(db: MockDb, row: MockDb["problemReports"][number]): ProblemReport {
  return {
    id: row.id,
    client_id: row.client_id,
    kind: row.kind,
    description: row.description,
    reported_by_name: personName(db, row.reported_by_id),
    section_id: row.section_id ?? null,
    equipment_code: row.equipment_id ? (db.equipment.find((e) => e.id === row.equipment_id)?.code ?? null) : null,
    occurred_at: row.occurred_at,
    received_at: row.received_at,
    lat: row.lat ?? null,
    lon: row.lon ?? null,
    has_photo: row.has_photo,
    photo_url: row.photo ?? null,
    status: row.status,
    acknowledged_by_name: row.acknowledged_by_name ?? null,
    acknowledged_at: row.acknowledged_at ?? null,
    resolved_by_name: row.resolved_by_name ?? null,
    resolved_at: row.resolved_at ?? null,
    resolution_note: row.resolution_note ?? null,
    loss: row.loss ?? null,
    // ADD-77: whole minutes from when it happened to when it was resolved; null while open.
    duration_min: row.resolved_at ? Math.max(0, Math.floor((Date.parse(row.resolved_at) - Date.parse(row.occurred_at)) / 60_000)) : null,
  };
}

function safetyView(db: MockDb, userId: string): SafetyRules {
  const ack = db.safetyAcks.filter((a) => a.user_id === userId).sort((a, b) => b.version - a.version)[0];
  return { ...db.safetyRules, rules: [...db.safetyRules.rules], acknowledged_version: ack?.version ?? null, acknowledged_at: ack?.acknowledged_at ?? null };
}

/** What still has to happen before a section's shift can be closed (SCP-11). */
function closeCheck(db: MockDb, shiftId: string, sectionId: string): ShiftCloseCheck {
  const shift = db.shifts.find((s) => s.id === shiftId);
  if (!shift) throw notFound("Shift");
  const blockers: ShiftCloseItem[] = [];
  const warnings: ShiftCloseItem[] = [];
  const deployments = db.deployments.filter((d) => d.shift_id === shiftId && d.section_id === sectionId);
  for (const d of deployments.filter((x) => ACTIVE.includes(x.status))) {
    blockers.push({ kind: "machine_not_returned", message: `${d.primary_equipment.code} is not back at base (${d.status})`, link: `/deployments/${d.id}` });
  }
  for (const d of deployments.filter((x) => x.status === "returned")) {
    const m = db.measurements[d.id];
    if (m?.status === "not_yet_available") {
      warnings.push({ kind: "measurement_pending", message: `${d.primary_equipment.code}: measurement still to come`, link: `/deployments/${d.id}` });
    }
  }
  const crew = db.people.filter((p) => p.role === "employee" && p.section_ids.includes(sectionId));
  const unmarked = crew.filter((w) => !db.attendance.find((a) => a.shift_id === shiftId && a.employee_id === w.id && a.status));
  if (unmarked.length > 0) {
    blockers.push({
      kind: "attendance_unmarked",
      message: `Attendance not marked for ${unmarked.length} ${unmarked.length === 1 ? "person" : "people"}: ${unmarked.map((w) => w.name).join(", ")}`,
      link: "/shift/attendance",
    });
  }
  const openRequests = db.shiftRequests.filter((r) => r.section_id === sectionId && (r.state === "open" || r.state === "escalated"));
  if (openRequests.length > 0) warnings.push({ kind: "requests_open", message: `${openRequests.length} crew request(s) still open`, link: "/shift/requests" });
  const openFuel = db.fuelRequests.filter((r) => r.section_id === sectionId && (r.state === "requested" || r.state === "approved"));
  if (openFuel.length > 0) warnings.push({ kind: "fuel_requests_open", message: `${openFuel.length} fuel request(s) not yet received`, link: "/fuel/requests" });
  const openProblems = db.problemReports.filter((p) => p.section_id === sectionId && p.status === "open");
  if (openProblems.length > 0) warnings.push({ kind: "problems_open", message: `${openProblems.length} problem report(s) still open`, link: "/shift/problem-reports" });
  const closure = db.shiftClosures.find((c) => c.shift_id === shiftId && c.section_id === sectionId);
  const hours = db.shiftHours.find((h) => h.shift_id === shiftId && h.section_id === sectionId);
  return {
    shift_id: shiftId,
    section_id: sectionId,
    blockers,
    warnings,
    closed_at: closure?.closed_at ?? null,
    closed_by_name: closure?.closed_by_name ?? null,
    handover_note: closure?.handover_note ?? null,
    handover_to_name: closure?.handover_to_name ?? null,
    // #40 / ADD-20 (CQ-55)
    started_at: hours?.started_at ?? null,
    ended_at: hours?.ended_at ?? null,
    handover_to_id: closure?.handover_to_id ?? null,
    handover_accepted_at: closure?.accepted_at ?? null,
    handover_accepted_by_name: closure?.accepted_by_name ?? null,
  };
}

export { closeCheck };

/** ADD-20: who may take over a section's shift. */
export const HANDOVER_ROLES = ["site_manager", "boss"] as const;

function myDay(db: MockDb, user: AuthedUser, now: Date): MyDay {
  const date = harareDate(now);
  const { from, to } = harareDayBounds(date);
  const inDay = (iso: string) => iso >= from && iso < to;
  const shift = currentShiftOf(db, now);
  const mine = db.deployments
    .filter((d) => d.operator.id === user.person.id && inDay(d.planned_start_at))
    .sort((a, b) => a.planned_start_at.localeCompare(b.planned_start_at));
  const deployment = mine.find((d) => ACTIVE.includes(d.status)) ?? mine.find((d) => d.status !== "cancelled") ?? null;
  const clocks = db.clockEvents.filter((c) => c.employee_id === user.person.id && inDay(c.occurred_at)).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  const last = clocks.at(-1);
  const shiftStatus: MyDay["shift_status"] = !shift ? "no_shift" : !last ? "not_clocked_in" : last.kind === "in" ? "on_shift" : "clocked_out";
  const sectionId = deployment?.section_id ?? user.person.section_ids[0];
  const section = db.sections.find((s) => s.id === sectionId);
  // CQ-39: the work area the supervisor chose at release; else the section's work area.
  const workArea =
    deployment?.work_area?.name ??
    (section ? (db.geofences.find((g) => g.kind === "work_area" && g.name.startsWith(section.name))?.name ?? section.name) : null);
  const checklist = (kind: "start_of_shift" | "end_of_shift") => {
    const row = db.checklists.find((c) => c.employee_id === user.person.id && c.shift_id === shift?.id && c.kind === kind);
    if (!row) return null;
    const { employee_id: _employee, ...rest } = row;
    return rest;
  };
  const start = checklist("start_of_shift");
  const end = checklist("end_of_shift");
  const confirmation = deployment ? db.assignmentConfirmations[deployment.id] : undefined;
  // #24: a worker without a release gets their machine or job from the crew list; #41: supervisor tasks.
  const crewRow = shift && !deployment ? db.crewAssignments.find((a) => a.shift_id === shift.id && a.employee_id === user.person.id) : undefined;
  const crewTasks = shift
    ? db.crewTasks.filter(
        (t) => t.shift_id === shift.id && user.person.section_ids.includes(t.section_id) && (t.employee === null || t.employee.id === user.person.id),
      )
    : [];
  const hours = shift ? db.shiftHours.find((h) => h.shift_id === shift.id && h.section_id === sectionId) : undefined;
  // ADD-40: unless self clock-in is switched on, the Site manager clocks the worker in and out.
  const selfClock = flagEnabled(db, "employee_self_clock", db.tenantId);
  const tasks: MyDay["tasks"] = [
    { key: "clock_in", label: selfClock ? "Clock in for the shift" : "Get clocked in by your manager", done: clocks.some((c) => c.kind === "in") },
  ];
  if (deployment) {
    tasks.push({ key: "confirm_assignment", label: `Confirm your assignment: ${deployment.primary_equipment.code}`, done: Boolean(confirmation) });
  } else if (crewRow) {
    const what = [crewRow.equipment?.code, crewRow.task].filter(Boolean).join(" · ");
    tasks.push({ key: "confirm_assignment", label: `Confirm your assignment: ${what}`, done: crewRow.confirmed_at !== null });
  }
  tasks.push({ key: "start_checklist", label: "Complete the safety checklist and confirm your PPE", done: Boolean(start) });
  if (deployment) {
    tasks.push({
      key: "operate",
      label: `Operate ${deployment.primary_equipment.code} in ${workArea ?? "your work area"}`,
      done: deployment.status === "finished" || deployment.status === "returned",
    });
  }
  for (const t of crewTasks.sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    tasks.push({
      key: `task_${t.id}`, label: taskLabel(t), done: t.done_at !== null, id: t.id, assigned_by_name: t.created_by_name,
      done_at: t.done_at, done_by_name: t.done_by_name,
    });
  }
  tasks.push({ key: "end_checklist", label: "End-of-shift checklist and handover", done: Boolean(end) });
  tasks.push({ key: "clock_out", label: selfClock ? "Clock out" : "Get clocked out by your manager", done: last?.kind === "out" });

  let progress: MyDay["progress"] = null;
  if (deployment && db.cameras.some((c) => c.purpose === "scoop_count" && c.assigned_equipment_code === deployment.primary_equipment.code)) {
    const e = computeEstimates(db, deployment, now);
    progress = {
      equipment_code: deployment.primary_equipment.code,
      cycles_accepted: e.scoops.accepted,
      cycles_expected: e.scoops.expected,
      camera_estimate_t: e.output.camera_estimate_t,
      expected_t: e.output.expected_t,
      measured_t: e.output.measured_t,
    };
  }
  const code = deployment?.primary_equipment.code;
  // Only alerts about my machine or my deployment; never finances or other people's records.
  const alerts = db.notifications
    .filter(
      (n) =>
        inDay(n.created_at) &&
        !n.kind.includes("cash") &&
        !n.kind.includes("attendance") &&
        ((code && `${n.title} ${n.body}`.includes(code)) || (deployment && n.link?.includes(deployment.id))),
    )
    .slice(0, 5);
  // ADD-13: open Safety stops and unsafe conditions in my section reach the whole section's crew.
  const hazards = db.problemReports
    .filter((p) => (p.kind === "safety_stop" || p.kind === "unsafe_condition") && p.status === "open" && p.section_id === sectionId && inDay(p.received_at))
    .sort((a, b) => b.received_at.localeCompare(a.received_at))
    .slice(0, 5)
    .map((p) => ({
      id: `hazard_${p.id}`,
      kind: p.kind,
      title: `${p.kind === "safety_stop" ? "SAFETY STOP" : "Unsafe condition"} in your section`,
      body: p.description.slice(0, 140),
      severity: p.kind === "safety_stop" ? ("critical" as const) : ("warning" as const),
      link: null,
      created_at: p.received_at,
      acked_at: null,
    }));
  return {
    date,
    shift_id: shift?.id ?? null,
    shift_status: shiftStatus,
    shift_start_at: deployment?.planned_start_at ?? shift?.starts_at ?? null,
    shift_finish_at: deployment?.planned_finish_at ?? shift?.ends_at ?? null,
    deployment_id: deployment?.id ?? null,
    supervisor_name: section ? personName(db, section.supervisor_id) : null,
    work_area_name: workArea,
    assignment_confirmed_at: confirmation?.confirmed_at ?? null,
    tasks,
    checklists: { start_of_shift: start, end_of_shift: end },
    progress,
    alerts: [...hazards, ...alerts.filter((a) => a.kind !== "safety_stop" && a.kind !== "unsafe_condition")],
    crew_assignment: crewRow
      ? {
          source: "crew_list", equipment: crewRow.equipment, task: crewRow.task, deployment_id: null,
          assigned_by_name: crewRow.assigned_by_name, assigned_at: crewRow.assigned_at, confirmed_at: crewRow.confirmed_at,
        }
      : null,
    shift_started_at: hours?.started_at ?? null,
    self_clock: selfClock,
    // ADD-48: my machine's task plan for the day.
    task_plan: deployment ? (db.taskPlans[deployment.id]?.tasks ?? []) : null,
  };
}


/* ------------------------------ settings (CQ-43) ------------------------------------------ */

/** Roles a Site manager may change; platform admins are managed by our team (Admin app). */
const TENANT_ROLES = ROLES.filter((r) => r !== "platform_admin");
const TENANT_PERMISSIONS = PERMISSIONS.filter((p) => !p.startsWith("platform."));
/** Permissions that may never change for a role, with the reason shown in Settings. */
const LOCKED: Partial<Record<Role, { permission: Permission; reason: string; keep: boolean }[]>> = {
  site_manager: [
    { permission: "settings.manage", reason: "The Site manager always keeps access to Settings.", keep: true },
    { permission: "user.manage", reason: "The Site manager always manages the accounts (ADD-22).", keep: true },
  ],
  employee: [
    { permission: "fuel.issue", reason: "Only the Fuel Controller or the Site manager issues fuel.", keep: false },
    { permission: "user.manage", reason: "Employees do not manage accounts.", keep: false },
    { permission: "user.manage.crew", reason: "Employees do not manage accounts.", keep: false },
  ],
};

function settingsView(db: MockDb): SiteSettings {
  const s = db.settings;
  return {
    operating_rules: { ...s.operating_rules },
    roles: TENANT_ROLES.map((role) => {
      const locked = LOCKED[role] ?? [];
      return {
        role,
        permissions: [...s.role_permissions[role]],
        editable: TENANT_PERMISSIONS.filter((p) => !locked.some((l) => l.permission === p)),
        locked_reasons: locked.map(({ permission, reason }) => ({ permission, reason })),
      };
    }),
    version: s.version,
    updated_by_name: s.updated_by_name,
    updated_at: s.updated_at,
  };
}

function checkVersion(db: MockDb, version: number) {
  if (version !== db.settings.version) {
    // CONTRACT-PROPOSAL (CQ-43): error code for an edit based on an old version.
    throw problem("VERSION_CONFLICT", `Someone changed the settings since you opened them (${db.settings.updated_by_name ?? "another user"}). Reload and try again.`);
  }
}

/* ------------------------------ people performance (CQ-42) -------------------------------- */

function performance(db: MockDb, user: AuthedUser, url: URL, now: Date): PersonPerformance[] {
  const { from, to } = periodOrToday(url, db);
  const inPeriod = (iso: string) => iso >= from && iso < to;
  const section = url.searchParams.get("section_id");
  const shifts = db.shifts.filter((s) => inPeriod(harareDayBounds(s.date).from) || (harareDayBounds(s.date).from <= from && harareDayBounds(s.date).to > from));
  const people = db.people.filter(
    (p) => p.role === "employee" && p.section_ids.some((s) => canSeeSection(user, s) && (!section || s === section)),
  );
  return people
    .map((person) => {
      const myShifts = shifts.filter((s) => s.section_ids.some((id) => person.section_ids.includes(id)));
      const rows = myShifts.map((s) => db.attendance.find((a) => a.shift_id === s.id && a.employee_id === person.id));
      const count = (st: string) => rows.filter((r) => r?.status === st).length;
      const clocks = db.clockEvents.filter((c) => c.employee_id === person.id && inPeriod(c.occurred_at)).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
      let hours = 0;
      let openIn: string | null = null;
      for (const c of clocks) {
        if (c.kind === "in") openIn = c.occurred_at;
        else if (openIn) {
          hours += (Date.parse(c.occurred_at) - Date.parse(openIn)) / 3_600_000;
          openIn = null;
        }
      }
      if (openIn) hours += Math.max(0, (Math.min(now.getTime(), Date.parse(to)) - Date.parse(openIn)) / 3_600_000);
      const deps = db.deployments.filter((d) => d.operator.id === person.id && d.status !== "cancelled" && inPeriod(d.planned_start_at));
      const estimates = deps.map((d) => computeEstimates(db, d, now));
      const withCamera = estimates.filter((e) => e.scoops.accepted !== null);
      const cam = estimates.map((e) => e.output.camera_estimate_t).filter((v) => v.available && v.value !== null);
      const measured = estimates.map((e) => e.output.measured_t).filter((v) => v.available && v.value !== null);
      const checklists = db.checklists.filter((c) => c.employee_id === person.id && myShifts.some((s) => s.id === c.shift_id));
      return {
        employee: { id: person.id, name: person.name },
        job: person.job,
        section_ids: [...person.section_ids],
        shifts: myShifts.length,
        present: count("present"),
        late: count("late"),
        absent: count("absent"),
        leave: count("leave"),
        unmarked: rows.filter((r) => !r?.status).length,
        hours_clocked: Math.round(hours * 100) / 100,
        clock_ins_outside_site: clocks.filter((c) => c.kind === "in" && c.inside_site === false).length,
        deployments: deps.length,
        cycles_accepted: withCamera.length > 0 ? withCamera.reduce((sum, e) => sum + (e.scoops.accepted ?? 0), 0) : null,
        camera_estimate_t: cam.length > 0 ? Math.round(cam.reduce((sum, v) => sum + (v.value ?? 0), 0) * 100) / 100 : null,
        // INV-10: null when nothing was measured, never 0 and never the estimate.
        measured_t: measured.length > 0 ? Math.round(measured.reduce((sum, v) => sum + (v.value ?? 0), 0) * 100) / 100 : null,
        checklists_completed: checklists.length,
        checklists_expected: myShifts.length * 2,
        simulated: cam.some((v) => v.simulated),
      };
    })
    .sort((a, b) => a.employee.name.localeCompare(b.employee.name));
}

export function operationsHandlers(r: Router): HttpHandler[] {
  return [
    /* ------------------------------------- dashboard -------------------------------------- */
    r.get("/dashboard", { permission: "overview.view" }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const hoursRaw = url.searchParams.get("forecast_hours");
      const params = parseBody(DashboardParams, {
        date: url.searchParams.get("date") ?? undefined,
        forecast_hours: hoursRaw === null ? undefined : Number(hoursRaw),
        section_id: url.searchParams.get("section_id") ?? undefined,
      });
      if (params.section_id) assertSection(db, user, params.section_id);
      return ok(
        computeDashboard(db, user, {
          date: params.date ?? harareDate(ctx.clock()),
          hours: params.forecast_hours ?? 4,
          sectionId: params.section_id,
          now: ctx.clock(),
        }),
      );
    }),

    /* ----------------------------------- fuel requests ------------------------------------ */
    r.get("/fuel-requests", { permission: ["fuel.view", "fuel.request"] }, ({ ctx, url, user }) => {
      const section = url.searchParams.get("section_id");
      const state = url.searchParams.get("state");
      const items = ctx
        .db()
        .fuelRequests.filter((f) => canSeeSection(user, f.section_id) && (!section || f.section_id === section) && (!state || f.state === state))
        .sort(byNewest("requested_at"))
        .map(({ requested_by_id: _by, ...rest }) => rest);
      return ok(paginate(items, url));
    }),

    // SCP-10: supervisors request fuel; they never issue it.
    r.post("/fuel-requests", { permission: "fuel.request" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateFuelRequestRequest, body);
      assertSection(db, user, input.section_id);
      const machine = db.equipment.find((e) => e.id === input.equipment_id);
      if (!machine) throw problem("VALIDATION_ERROR", "Choose a machine.", [{ field: "equipment_id", message: "Unknown machine" }]);
      if (input.litres > machine.tank_capacity_l) {
        throw problem("VALIDATION_ERROR", `${machine.code} holds ${machine.tank_capacity_l} L.`, [
          { field: "litres", message: `At most the ${machine.tank_capacity_l} L tank` },
        ]);
      }
      // ADD-58: within the machine's fuel plan for the day it is approved at once by the System (the
      // plan's money is in the approved budget); beyond it, the Boss decides and is told.
      const now = ctx.clock().toISOString();
      const check = fuelPlanCheck(db, machine.id, harareDate(ctx.clock()), input.litres);
      const row: FuelRequestRow = {
        id: ctx.newId("frq"),
        section_id: input.section_id,
        equipment: { id: machine.id, code: machine.code },
        deployment_id: input.deployment_id ?? null,
        litres_requested: input.litres,
        reason: input.reason.trim(),
        low_fuel: input.low_fuel,
        state: check.within ? "approved" : "requested",
        requested_by_name: user.person.name,
        requested_by_id: user.person.id,
        requested_at: now,
        decided_by_name: check.within ? "System" : null,
        decided_at: check.within ? now : null,
        decision_note: check.within ? `Within the day's fuel plan (${machine.code}: ${check.planned_l} L planned, ${check.committed_l} L already issued or approved)` : null,
        received: null,
        plan_check: check,
        // additions.md §L (CQ-84): beyond the plan, its USD value (oldest delivery first) and the limits.
        money_check: check.within ? null : moneyCheck(db, input.litres),
      };
      db.fuelRequests.unshift(row);
      if (input.low_fuel) {
        notify(ctx, "low_fuel", "warning", `Low fuel: ${input.litres} L for ${machine.code}`, `${user.person.name}: ${row.reason}`, "/fuel/requests");
      }
      if (!check.within) {
        const why = check.planned_l === null ? `${machine.code} has no fuel planned for today` : `${check.over_l} L beyond ${machine.code}'s plan of ${check.planned_l} L`;
        const worth = row.money_check?.value ? ` Worth USD ${row.money_check.value.amount}.` : " No complete price recorded.";
        const two = row.money_check?.required === 2 ? " Needs two different executives." : "";
        notify(ctx, "fuel_beyond_plan", "warning", `Fuel to approve: ${input.litres} L for ${machine.code}`, `${user.person.name}: ${row.reason}. ${why}.${worth}${two}`, "/fuel/requests");
      }
      const { requested_by_id: _by, ...view } = row;
      return created(view);
    }),

    ...(["approve", "reject"] as const).map((action) =>
      r.post(`/fuel-requests/:id/${action}`, { permission: "fuel.request.decide" }, ({ ctx, params, body, user }) => {
        const db = ctx.db();
        const input = parseBody(FuelRequestDecisionRequest, body ?? {});
        const row = db.fuelRequests.find((f) => f.id === params.id);
        if (!row) throw notFound("Fuel request");
        if (row.requested_by_id === user.person.id) throw problem("FORBIDDEN", "You cannot decide your own fuel request.");
        if (row.state !== "requested") throw problem("SEQUENCE_VIOLATION", `This request is already ${row.state}.`);
        if (action === "reject" && !input.note?.trim()) {
          throw problem("VALIDATION_ERROR", "Say why the request is rejected.", [{ field: "note", message: "A reason is required" }]);
        }
        if (action === "approve" && row.money_check) {
          // additions.md §L: above the limit (or with no complete price) two different executives approve.
          const given = db.fuelApprovers[row.id] ?? [];
          if (given.includes(user.person.id)) throw problem("APPROVAL_ALREADY_GIVEN", "You approved this request: a different executive gives the second.");
          db.fuelApprovers[row.id] = [...given, user.person.id];
          row.money_check = { ...row.money_check, approvals: [...row.money_check.approvals, { by_name: user.person.name, at: ctx.clock().toISOString() }] };
          if (row.money_check.approvals.length < row.money_check.required) {
            notify(ctx, "fuel_second_approval_needed", "info", `Fuel: second approval needed for ${row.equipment.code}`, `${row.litres_requested} L. First approved by ${user.person.name}; a different executive must approve.`, "/decisions");
            const { requested_by_id: _by, ...pending } = row;
            return ok(pending);
          }
        }
        row.state = action === "approve" ? "approved" : "rejected";
        row.decided_by_name = user.person.name;
        row.decided_at = ctx.clock().toISOString();
        row.decision_note = input.note?.trim() || null;
        const { requested_by_id: _by, ...view } = row;
        return ok(view);
      }),
    ),

    r.post("/fuel-requests/:id/received", { permission: "fuel.request" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(FuelReceivedRequest, body);
      const row = db.fuelRequests.find((f) => f.id === params.id);
      if (!row) throw notFound("Fuel request");
      assertSection(db, user, row.section_id);
      if (row.state !== "approved") {
        throw problem("SEQUENCE_VIOLATION", row.state === "requested" ? "Wait for the Boss to approve the request." : `This request is ${row.state}.`);
      }
      if (input.received_at > ctx.clock().toISOString()) {
        throw problem("VALIDATION_ERROR", "Cannot be in the future.", [{ field: "received_at", message: "Cannot be in the future" }]);
      }
      const deployment = row.deployment_id ? db.deployments.find((d) => d.id === row.deployment_id) : undefined;
      const rate = deployment?.snapshot.working_fuel_l_per_h ?? 0;
      const hours = rate > 0 ? input.litres / rate : null;
      row.state = "received";
      row.received = {
        litres: input.litres,
        received_at: input.received_at,
        confirmed_by_name: user.person.name,
        lasts_until_at: hours === null ? null : addMinutes(input.received_at, Math.round(hours * 60)),
        lasts_assumptions:
          hours === null
            ? ["No working fuel rate for this machine: cannot estimate"]
            : [
                `${input.litres} L ÷ ${rate} L/h working (figures ${deployment?.snapshot.id}) = ${Math.round(hours * 10) / 10} h`,
                "Estimate: check the gauge before relying on it",
              ],
      };
      const { requested_by_id: _by, ...view } = row;
      return ok(view);
    }),

    /* ----------------------------------- shift requests ----------------------------------- */
    r.get("/shift-requests", { permission: ["request.create", "request.escalate", "request.decide"] }, ({ ctx, url, user }) => {
      const section = url.searchParams.get("section_id");
      const state = url.searchParams.get("state");
      const items = ctx
        .db()
        .shiftRequests.filter((row) =>
          user.person.role === "employee"
            ? row.requested_by_id === user.person.id || row.for_employee?.id === user.person.id
            : canSeeSection(user, row.section_id),
        )
        .filter((row) => (!section || row.section_id === section) && (!state || row.state === state))
        .sort(byNewest("requested_at"))
        .map((row) => shiftRequestView(row, user));
      return ok(paginate(items, url));
    }),

    r.post("/shift-requests", { permission: "request.create" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateShiftRequestRequest, body);
      assertSection(db, user, input.section_id);
      if (input.estimated_value && !isPositiveMoney(input.estimated_value)) {
        throw problem("VALIDATION_ERROR", "The value must be more than zero.", [{ field: "estimated_value.amount", message: "Must be more than zero" }]);
      }
      let forEmployee: { id: string; name: string } | null = null;
      if (user.person.role === "employee") {
        forEmployee = { id: user.person.id, name: user.person.name };
      } else if (input.for_employee_id) {
        const worker = db.people.find((p) => p.id === input.for_employee_id && p.role === "employee" && p.section_ids.includes(input.section_id));
        if (!worker) {
          throw problem("VALIDATION_ERROR", "Choose someone from this section's crew.", [{ field: "for_employee_id", message: "Not in this section's crew" }]);
        }
        forEmployee = { id: worker.id, name: worker.name };
      }
      const shift = currentShiftOf(db, ctx.clock());
      const row: ShiftRequestRow = {
        id: ctx.newId("srq"),
        section_id: input.section_id,
        shift_id: shift?.id ?? null,
        kind: input.kind,
        for_employee: forEmployee,
        note: input.note.trim(),
        has_photo: Boolean(input.photo),
        photo_url: input.photo ?? null,
        estimated_value: input.estimated_value ?? null,
        // ADD-37: an employee's request waits for the Site manager ("open"); a manager's own request is
        // already with management ("escalated") and another manager decides it (as INV-21).
        state: user.person.role === "employee" ? "open" : "escalated",
        escalated_by_name: user.person.role === "employee" ? null : user.person.name,
        escalated_at: user.person.role === "employee" ? null : ctx.clock().toISOString(),
        requested_by_name: user.person.name,
        requested_by_id: user.person.id,
        requested_at: ctx.clock().toISOString(),
        decided_by_name: null,
        decided_at: null,
        decision_note: null,
      };
      db.shiftRequests.unshift(row);
      notify(ctx, "shift_request", "info", `${user.person.name} requests ${input.kind === "ppe" ? "PPE" : input.kind}`, row.note.slice(0, 140), "/shift/requests");
      return created(shiftRequestView(row, user));
    }),

    // ADD-11: pass to the Project Manager; an adjustment keeps what was first asked and needs a reason.
    r.post("/shift-requests/:id/escalate", { permission: "request.escalate" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(EscalateShiftRequestRequest, body ?? {});
      const row = db.shiftRequests.find((x) => x.id === params.id);
      if (!row) throw notFound("Request");
      assertSection(db, user, row.section_id);
      if (row.state !== "open") throw problem("SEQUENCE_VIOLATION", `This request is already ${row.state}.`);
      const now = ctx.clock().toISOString();
      if (input.changes) {
        if (input.changes.estimated_value && !isPositiveMoney(input.changes.estimated_value)) {
          throw problem("VALIDATION_ERROR", "The value must be more than zero.", [{ field: "changes.estimated_value.amount", message: "Must be more than zero" }]);
        }
        const reason = input.reason?.trim();
        if (!reason) throw problem("VALIDATION_ERROR", "Say why you changed it.", [{ field: "reason", message: "A reason is required" }]);
        row.original ??= { kind: row.kind, note: row.note, estimated_value: row.estimated_value ?? null };
        row.kind = input.changes.kind;
        row.note = input.changes.note.trim();
        row.estimated_value = input.changes.estimated_value ?? null;
        row.adjusted_by_name = user.person.name;
        row.adjusted_at = now;
        row.adjustment_reason = reason;
      }
      row.state = "escalated";
      row.escalated_by_name = user.person.name;
      row.escalated_at = now;
      notify(
        ctx,
        "shift_request_escalated",
        "info",
        `${user.person.name} escalated a request${row.original ? " (adjusted)" : ""}`,
        row.note.slice(0, 140),
        "/shift/requests",
      );
      return ok(shiftRequestView(row, user));
    }),

    r.post("/shift-requests/:id/decision", { permission: ["request.escalate", "request.decide"] }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(ShiftRequestDecisionRequest, body);
      const row = db.shiftRequests.find((x) => x.id === params.id);
      if (!row) throw notFound("Request");
      assertSection(db, user, row.section_id);
      // As INV-21: nobody decides their own request.
      if (row.requested_by_id === user.person.id) throw problem("FORBIDDEN", "You cannot decide your own request. Another manager decides it.");
      // ADD-37: whoever holds request.decide decides directly. A role that only escalates (a site may
      // still grant request.escalate in Settings) rejects before escalating, or hands over what was approved.
      const manager = user.permissions.includes("request.decide");
      if (!manager && input.decision === "approved") throw problem("FORBIDDEN", "Escalate the request: a manager approves it.");
      if (row.state === "rejected" || row.state === "fulfilled") throw problem("SEQUENCE_VIOLATION", `This request is already ${row.state}.`);
      if (input.decision === "fulfilled") {
        if (row.state !== "approved") throw problem("SEQUENCE_VIOLATION", "Only an approved request can be marked delivered.");
      } else if (row.state === "approved") {
        throw problem("SEQUENCE_VIOLATION", "This request is already approved.");
      } else if (!manager && row.state !== "open") {
        throw problem("SEQUENCE_VIOLATION", "This request is with the Site manager.");
      }
      if (input.decision === "rejected" && !input.note?.trim()) {
        throw problem("VALIDATION_ERROR", "Say why the request is rejected.", [{ field: "note", message: "A reason is required" }]);
      }
      if (input.decision === "approved" && row.estimated_value) {
        // ADD-39: the money goes through the budget like any cash request: approved at once within the
        // weekly budget, otherwise it waits for the Boss. The cashier still releases it (INV-17).
        const cash = openCashRequest(ctx, {
          section_id: row.section_id, purpose: `Crew request: ${row.note}`, amount: row.estimated_value,
          category: REQUEST_BUDGET_CATEGORY[row.kind], requested_by: { id: row.requested_by_id, name: row.requested_by_name },
          requested_at: row.requested_at,
        });
        row.cash_request_id = cash.id;
      }
      if (input.decision === "rejected") row.rejected_stage = manager ? "management" : "supervisor";
      row.state = input.decision;
      row.decided_by_name = user.person.name;
      row.decided_at = ctx.clock().toISOString();
      row.decision_note = input.note?.trim() || null;
      return ok(shiftRequestView(row, user));
    }),

    /* ------------------------------------- inspections ------------------------------------ */
    r.get("/inspections", { permission: "deployment.view" }, ({ ctx, url, user }) => {
      const section = url.searchParams.get("section_id");
      const fromQ = url.searchParams.get("from");
      const toQ = url.searchParams.get("to");
      const items = ctx
        .db()
        .inspections.filter(
          (i) =>
            canSeeSection(user, i.section_id) &&
            (!section || i.section_id === section) &&
            (!fromQ || i.inspected_at >= new Date(fromQ).toISOString()) &&
            (!toQ || i.inspected_at < new Date(toQ).toISOString()),
        )
        .sort(byNewest("inspected_at"));
      return ok(paginate(items, url));
    }),

    r.post("/inspections", { permission: "inspection.record" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateInspectionRequest, body);
      assertSection(db, user, input.section_id);
      const machine = db.equipment.find((e) => e.id === input.equipment_id);
      if (!machine) throw problem("VALIDATION_ERROR", "Choose a machine.", [{ field: "equipment_id", message: "Unknown machine" }]);
      const missing = PRESTART_ITEMS.filter((i) => !input.items.some((x) => x.key === i.key));
      if (missing.length > 0) {
        throw problem("VALIDATION_ERROR", "Answer every checklist item.", missing.map((i) => ({ field: `items.${i.key}`, message: "Answer OK or defect" })));
      }
      const defects = input.items.some((i) => !i.ok);
      if (defects && !input.defects_note?.trim()) {
        throw problem("VALIDATION_ERROR", "Describe the defects.", [{ field: "defects_note", message: "Describe the defects" }]);
      }
      const inspection: Inspection = {
        id: ctx.newId("ins"),
        equipment: { id: machine.id, code: machine.code },
        section_id: input.section_id,
        inspected_by_name: user.person.name,
        inspected_at: input.inspected_at,
        items: input.items.map((i) => ({ key: i.key, ok: i.ok, note: i.note ?? null })),
        result: defects ? "defects" : "pass",
        defects_note: input.defects_note?.trim() || null,
      };
      db.inspections.unshift(inspection);
      if (defects) notify(ctx, "inspection_defects", "warning", `${machine.code} failed its pre-start check`, inspection.defects_note ?? "", "/shift/inspections");
      return created(inspection);
    }),

    /* ------------------------------- employee: my day, checklists ------------------------- */
    r.get("/me/today", { permission: ["checklist.self", "clock.self"] }, ({ ctx, user }) => ok(myDay(ctx.db(), user, ctx.clock()))),

    r.post("/checklists", { permission: "checklist.self" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateChecklistRequest, body);
      const shift = db.shifts.find((s) => s.id === input.shift_id);
      if (!shift) throw problem("VALIDATION_ERROR", "There is no such shift.", [{ field: "shift_id", message: "Unknown shift" }]);
      const items = input.kind === "start_of_shift" ? START_OF_SHIFT_ITEMS : END_OF_SHIFT_ITEMS;
      const missing = items.filter((i) => !input.items.some((x) => x.key === i.key));
      if (missing.length > 0) {
        throw problem("VALIDATION_ERROR", "Answer every item.", missing.map((i) => ({ field: `items.${i.key}`, message: "Answer yes or no" })));
      }
      if (input.kind === "start_of_shift" && input.ppe_ok === undefined) {
        throw problem("VALIDATION_ERROR", "Say if your PPE is available.", [{ field: "ppe_ok", message: "Required" }]);
      }
      if (input.kind === "end_of_shift" && !input.handover_to_name?.trim()) {
        throw problem("VALIDATION_ERROR", "Name who you handed over to.", [{ field: "handover_to_name", message: "Required" }]);
      }
      if (db.checklists.some((c) => c.employee_id === user.person.id && c.shift_id === shift.id && c.kind === input.kind)) {
        throw problem("SEQUENCE_VIOLATION", "You already completed this checklist for today.");
      }
      if (input.kind === "end_of_shift" && !db.checklists.some((c) => c.employee_id === user.person.id && c.shift_id === shift.id && c.kind === "start_of_shift")) {
        throw problem("SEQUENCE_VIOLATION", "Complete the start-of-shift checklist first.");
      }
      const row = {
        id: ctx.newId("chk"),
        kind: input.kind,
        shift_id: shift.id,
        deployment_id: input.deployment_id ?? null,
        employee_id: user.person.id,
        completed_at: ctx.clock().toISOString(),
        items: input.items,
        ppe_ok: input.ppe_ok ?? null,
        ppe_missing: input.ppe_missing?.trim() || null,
        handover_to_name: input.handover_to_name?.trim() || null,
        note: input.note?.trim() || null,
      };
      db.checklists.push(row);
      const failed = input.items.filter((i) => !i.ok).length;
      if (input.ppe_ok === false || failed > 0) {
        notify(
          ctx,
          "checklist_concern",
          "warning",
          `${user.person.name}: ${input.ppe_ok === false ? "PPE missing" : `${failed} safety item(s) answered No`}`,
          input.ppe_missing?.trim() || "See the checklist.",
          "/shift/attendance",
        );
      }
      const { employee_id: _e, ...view } = row;
      return created(view);
    }),

    r.post("/deployments/:id/assignment-confirmation", { permission: "checklist.self" }, ({ ctx, params, user }) => {
      const db = ctx.db();
      const deployment = db.deployments.find((d) => d.id === params.id);
      if (!deployment || !canSeeDeployment(user, deployment)) throw notFound("Deployment");
      if (deployment.operator.id !== user.person.id) throw problem("FORBIDDEN", "Only the assigned operator confirms this assignment.");
      if (deployment.status === "cancelled") throw problem("SEQUENCE_VIOLATION", "This assignment was cancelled.");
      const existing = db.assignmentConfirmations[deployment.id];
      const confirmation = existing ?? { confirmed_at: ctx.clock().toISOString(), confirmed_by_name: user.person.name };
      db.assignmentConfirmations[deployment.id] = confirmation;
      return ok({ deployment_id: deployment.id, ...confirmation });
    }),

    /* ----------------------------------- problem reports ---------------------------------- */
    r.get("/problem-reports", { permission: ["field_report.create", "overview.view"] }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const section = url.searchParams.get("section_id");
      const status = url.searchParams.get("status");
      const items = db.problemReports
        .filter((p) =>
          user.person.role === "employee" ? p.reported_by_id === user.person.id : isSiteWide(user.person) || (p.section_id ? canSeeSection(user, p.section_id) : false),
        )
        .filter((p) => (!section || p.section_id === section) && (!status || p.status === status))
        .sort(byNewest("occurred_at"))
        .map((p) => problemReportView(db, p));
      return ok(paginate(items, url));
    }),

    // ADD-14: "Seen — on my way"; the reporter sees who saw it.
    r.post("/problem-reports/:id/acknowledge", { permission: "problem.resolve" }, ({ ctx, params, user }) => {
      const db = ctx.db();
      const row = db.problemReports.find((p) => p.id === params.id);
      if (!row) throw notFound("Problem report");
      if (row.section_id) assertSection(db, user, row.section_id);
      row.acknowledged_by_name ??= user.person.name;
      row.acknowledged_at ??= ctx.clock().toISOString();
      return ok(problemReportView(db, row));
    }),

    /* ------------------------------------ safety rules (ADD-12) --------------------------- */
    r.get("/safety-rules", {}, ({ ctx, user }) => ok(safetyView(ctx.db(), user.person.id))),

    r.put("/safety-rules", { permission: "settings.manage" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(UpdateSafetyRulesRequest, body);
      if (input.version !== db.safetyRules.version) {
        throw problem("VERSION_CONFLICT", `Someone changed the safety rules since you opened them (${db.safetyRules.updated_by_name ?? "another user"}).`);
      }
      db.safetyRules = { version: db.safetyRules.version + 1, rules: input.rules.map((r) => r.trim()), updated_by_name: user.person.name, updated_at: ctx.clock().toISOString() };
      return ok(safetyView(db, user.person.id));
    }),

    r.post("/safety-rules/acknowledge", {}, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(AcknowledgeSafetyRulesRequest, body);
      if (input.version !== db.safetyRules.version) throw problem("VERSION_CONFLICT", "The safety rules changed. Read the new rules and confirm again.");
      if (!db.safetyAcks.some((a) => a.user_id === user.person.id && a.version === input.version)) {
        db.safetyAcks.push({ user_id: user.person.id, version: input.version, acknowledged_at: ctx.clock().toISOString() });
      }
      return ok(safetyView(db, user.person.id));
    }),

    // ADD-77: the recorded cause, what it affected, who owns the fix and by when. Recording again
    // replaces it; nothing is filled in by the server (causes and owners are never guessed).
    r.post("/problem-reports/:id/loss", { permission: "problem.resolve" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(RecordProblemLossRequest, body);
      const row = db.problemReports.find((p) => p.id === params.id);
      if (!row) throw notFound("Problem report");
      if (row.section_id) assertSection(db, user, row.section_id);
      const owner = db.people.find((p) => p.id === input.owner_id && !p.deleted);
      if (!owner) throw problem("VALIDATION_ERROR", "No such person.", [{ field: "owner_id", message: "No such person" }]);
      if (Date.parse(input.expected_resolution_at) < Date.parse(row.occurred_at)) {
        throw problem("VALIDATION_ERROR", "Cannot be resolved before it happened.", [{ field: "expected_resolution_at", message: "Cannot be before the problem" }]);
      }
      row.loss = {
        cause: input.cause.trim(), affected: input.affected.trim(), owner: { id: owner.id, name: owner.name },
        corrective_action: input.corrective_action.trim(), expected_resolution_at: new Date(input.expected_resolution_at).toISOString(),
        recorded_by_name: user.person.name, recorded_at: ctx.clock().toISOString(),
      };
      return ok(problemReportView(db, row));
    }),

    r.post("/problem-reports/:id/resolve", { permission: "problem.resolve" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(ResolveProblemReportRequest, body);
      const row = db.problemReports.find((p) => p.id === params.id);
      if (!row) throw notFound("Problem report");
      if (row.section_id) assertSection(db, user, row.section_id);
      if (row.status === "resolved") throw problem("SEQUENCE_VIOLATION", `Already resolved by ${row.resolved_by_name ?? "someone"}.`);
      row.status = "resolved";
      row.acknowledged_by_name ??= user.person.name;
      row.acknowledged_at ??= ctx.clock().toISOString();
      row.resolved_by_name = user.person.name;
      row.resolved_at = ctx.clock().toISOString();
      row.resolution_note = input.note.trim();
      return ok(problemReportView(db, row));
    }),

    /* ------------------------------- people and settings ---------------------------------- */
    r.get("/people/performance", { permission: "people.view" }, ({ ctx, url, user }) => {
      periodFilter(url);
      return ok(paginate(performance(ctx.db(), user, url, ctx.clock()), url));
    }),

    // Supervisors read the operating rules for release defaults; only the PM changes them.
    r.get("/settings", { permission: ["settings.manage", "deployment.release"] }, ({ ctx }) => ok(settingsView(ctx.db()))),

    r.put("/settings/operating-rules", { permission: "settings.manage" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(UpdateOperatingRulesRequest, body);
      checkVersion(db, input.version);
      const { version: _v, ...rules } = input;
      db.settings = { ...db.settings, operating_rules: rules, version: db.settings.version + 1, updated_by_name: user.person.name, updated_at: ctx.clock().toISOString() };
      return ok(settingsView(db));
    }),

    r.put("/settings/roles/:role", { permission: "settings.manage" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const role = Role.safeParse(params.role);
      if (!role.success || role.data === "platform_admin") throw notFound("Role");
      const input = parseBody(UpdateRolePermissionsRequest, body);
      checkVersion(db, input.version);
      const errors: { field: string; message: string }[] = [];
      for (const p of input.permissions) if (p.startsWith("platform.")) errors.push({ field: "permissions", message: `${p} is for the Mine360 team only` });
      for (const lock of LOCKED[role.data] ?? []) {
        if (lock.keep && !input.permissions.includes(lock.permission)) errors.push({ field: "permissions", message: lock.reason });
        if (!lock.keep && input.permissions.includes(lock.permission)) errors.push({ field: "permissions", message: lock.reason });
      }
      if (errors.length > 0) throw problem("VALIDATION_ERROR", errors.map((e) => e.message).join(" "), errors);
      db.settings = {
        ...db.settings,
        role_permissions: { ...db.settings.role_permissions, [role.data]: [...new Set(input.permissions)] },
        version: db.settings.version + 1,
        updated_by_name: user.person.name,
        updated_at: ctx.clock().toISOString(),
      };
      return ok(settingsView(db));
    }),

    /* ------------------------------------- shift close ------------------------------------ */
    r.get("/shifts/:id/close-check", { permission: "shift.view" }, ({ ctx, params, url, user }) => {
      const db = ctx.db();
      const sectionId = url.searchParams.get("section_id");
      if (!sectionId) throw problem("VALIDATION_ERROR", "section_id is required.", [{ field: "section_id", message: "Required" }]);
      assertSection(db, user, sectionId);
      return ok(closeCheck(db, params.id ?? "", sectionId));
    }),

    r.post("/shifts/:id/close", { permission: "shift.close" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CloseShiftRequest, body);
      assertSection(db, user, input.section_id);
      const check = closeCheck(db, params.id ?? "", input.section_id);
      if (check.closed_at) throw problem("SEQUENCE_VIOLATION", `This shift was already closed by ${check.closed_by_name}.`);
      if (check.blockers.length > 0) {
        throw problem("SEQUENCE_VIOLATION", `Not ready to close: ${check.blockers.map((b) => b.message).join("; ")}.`);
      }
      // ADD-20: a named person (supervisor, PM or boss) takes over and accepts.
      let handoverTo = input.handover_to_name?.trim() || null;
      let taker: (typeof db.people)[number] | undefined;
      if (input.handover_to_id) {
        taker = db.people.find((p) => p.id === input.handover_to_id && !p.deleted && p.active !== false);
        if (!taker || !(HANDOVER_ROLES as readonly string[]).includes(taker.role)) {
          throw problem("VALIDATION_ERROR", "Choose who takes over.", [{ field: "handover_to_id", message: "Choose a manager" }]);
        }
        if (taker.id === user.person.id) throw problem("VALIDATION_ERROR", "Hand over to someone else.", [{ field: "handover_to_id", message: "Not yourself" }]);
        handoverTo = taker.name;
      }
      // #40: when the section's shift actually ended (default now).
      const now = ctx.clock().toISOString();
      const endedAt = input.ended_at ? new Date(input.ended_at).toISOString() : now;
      if (Date.parse(endedAt) > Date.parse(now) + 5 * 60_000) throw problem("VALIDATION_ERROR", "That time is in the future.", [{ field: "ended_at", message: "Cannot be in the future" }]);
      let hours = db.shiftHours.find((h) => h.shift_id === check.shift_id && h.section_id === input.section_id);
      if (hours?.started_at && endedAt < hours.started_at) {
        throw problem("SEQUENCE_VIOLATION", `The shift started at ${harareClock(hours.started_at)}; it cannot end before that.`, [
          { field: "ended_at", message: `Not before the ${harareClock(hours.started_at)} start` },
        ]);
      }
      if (!hours) {
        hours = { shift_id: check.shift_id, section_id: input.section_id, started_at: null, started_by_name: null, ended_at: null, ended_by_name: null };
        db.shiftHours.push(hours);
      }
      hours.ended_at = endedAt;
      hours.ended_by_name = user.person.name;
      db.shiftClosures.push({
        shift_id: check.shift_id,
        section_id: input.section_id,
        closed_at: now,
        closed_by_name: user.person.name,
        handover_note: input.handover_note.trim(),
        handover_to_name: handoverTo,
        handover_to_id: taker?.id ?? null,
        accepted_at: null,
        accepted_by_name: null,
      });
      const section = db.sections.find((s) => s.id === input.section_id)?.name ?? input.section_id;
      if (taker) notify(ctx, "handover_waiting", "warning", `${user.person.name} handed over ${section} to ${taker.name}`, input.handover_note.trim().slice(0, 140), "/");
      notify(ctx, "shift_closed", "info", `${section} shift closed by ${user.person.name}`, input.handover_note.trim().slice(0, 140), "/project-control");
      return ok(closeCheck(db, check.shift_id, input.section_id));
    }),
  ];
}
