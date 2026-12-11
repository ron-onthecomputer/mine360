import {
  CancelDeploymentRequest,
  ChangeOperatorRequest,
  DepartDeploymentRequest,
  DeploymentStatus,
  EndPauseRequest,
  FuelAddedRequest,
  OccurredAtRequest,
  ReleaseDeploymentRequest,
  StartPauseRequest,
  type Deployment,
  type DeploymentEvent,
  type FieldError,
  type Measurement,
  type OperatorPeriod,
  type Pause,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { assertFuelAllowed, gradingOf } from "../planning";
import { z } from "zod";
import { harareDate, harareDayBounds } from "../clock";
import { computeEstimates } from "../estimates";
import { assertSection, canSeeDeployment, canSeeSection, paginate } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type AuthedRouteRequest, type Router } from "../route";
import type { AuthedUser, MockContext, MockDb, MockDeploymentEvent } from "../types";

/** Deployments that still hold their bookings (INV-06). */
export const ACTIVE_STATUSES: readonly Deployment["status"][] = ["released", "departed", "working", "paused", "finished"];

const EVENT_ORDER: DeploymentEvent["kind"][] = [
  "released", "operator_changed", "departed", "work_started", "paused", "resumed", "fuel_added", "finished", "returned", "cancelled",
];

interface OperatorChange {
  from: { id: string; name: string };
  to: { id: string; name: string };
  reason: string;
}

/**
 * ADD-76: each operator's period, from the release and the operator_changed events. The original
 * operator is the first change's "from" (or the deployment's operator when nobody changed).
 */
export function operatorPeriods(db: MockDb, deployment: Deployment): OperatorPeriod[] {
  const events = timelineOf(db, deployment.id);
  const released = events.find((e) => e.kind === "released")?.occurred_at ?? deployment.planned_start_at;
  const changes = events.filter((e) => e.kind === "operator_changed");
  const first = (changes[0]?.payload as OperatorChange | undefined)?.from ?? deployment.operator;
  const periods: OperatorPeriod[] = [{ operator: first, from: released, to: null, changed_by_name: null, reason: null }];
  for (const e of changes) {
    const change = e.payload as unknown as OperatorChange;
    const last = periods.at(-1);
    if (last) last.to = e.occurred_at;
    periods.push({ operator: change.to, from: e.occurred_at, to: null, changed_by_name: e.reported_by_name ?? null, reason: change.reason });
  }
  return periods;
}

const harareClock = (iso: string) =>
  new Date(Date.parse(iso) + 2 * 3_600_000).toISOString().slice(11, 16);

export function timelineOf(db: MockDb, deploymentId: string): DeploymentEvent[] {
  return db.events
    .filter((e) => e.deployment_id === deploymentId)
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at) || EVENT_ORDER.indexOf(a.kind) - EVENT_ORDER.indexOf(b.kind))
    .map(({ deployment_id: _omit, ...event }) => event);
}

/** ADD-07: a machine needs a passed pre-start inspection today; the latest one counts. */
function prestartProblem(db: MockDb, equipmentId: string, code: string, now: Date): string | null {
  const { from, to } = harareDayBounds(harareDate(now));
  const latest = db.inspections
    .filter((i) => i.equipment.id === equipmentId && i.inspected_at >= from && i.inspected_at < to)
    .sort((a, b) => b.inspected_at.localeCompare(a.inspected_at))[0];
  if (!latest) return `${code} has no pre-start inspection today`;
  if (latest.result !== "pass") return `${code} failed its pre-start check at ${harareClock(latest.inspected_at)}: inspect it again`;
  return null;
}

function eventsOf(db: MockDb, deploymentId: string, kind: DeploymentEvent["kind"]): MockDeploymentEvent[] {
  return db.events
    .filter((e) => e.deployment_id === deploymentId && e.kind === kind)
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
}

/**
 * A booking runs from the deployment's planned start and stays open until it is returned or
 * cancelled, so a new window [start, finish) overlaps it when it ends after that start.
 */
function overlapsActiveBooking(existing: Deployment, finish: string): boolean {
  return ACTIVE_STATUSES.includes(existing.status) && Date.parse(finish) > Date.parse(existing.planned_start_at);
}

function bookedEquipmentIds(d: Deployment): string[] {
  return [d.primary_equipment.id, ...d.support_equipment.map((s) => s.id)];
}

/** After return or cancel: machines with no other active deployment are available again. */
function freeBookings(db: MockDb, deployment: Deployment): void {
  for (const equipmentId of bookedEquipmentIds(deployment)) {
    const stillBooked = db.deployments.some(
      (d) => d.id !== deployment.id && ACTIVE_STATUSES.includes(d.status) && bookedEquipmentIds(d).includes(equipmentId),
    );
    const machine = db.equipment.find((e) => e.id === equipmentId);
    if (machine && !stillBooked) machine.status = "available";
  }
}

export function findDeployment(db: MockDb, user: AuthedUser, id: string): Deployment {
  const deployment = db.deployments.find((d) => d.id === id);
  if (!deployment) throw notFound("Deployment");
  if (!canSeeDeployment(user, deployment)) {
    if (user.person.role === "employee") throw problem("FORBIDDEN", "This is not your deployment.");
    assertSection(db, user, deployment.section_id);
  }
  return deployment;
}

/** Times reported by people may be late, never more than 5 minutes in the future. */
function assertNotFuture(ctx: MockContext, iso: string, field: string): void {
  if (Date.parse(iso) > ctx.clock().getTime() + 5 * 60_000) {
    throw problem("VALIDATION_ERROR", "That time is in the future.", [{ field, message: "Cannot be in the future" }]);
  }
}

function sequence(detail: string, field?: string): never {
  throw problem("SEQUENCE_VIOLATION", detail, field ? [{ field, message: detail }] : undefined);
}

function requireStatus(deployment: Deployment, allowed: readonly Deployment["status"][], action: string): void {
  if (!allowed.includes(deployment.status)) {
    sequence(`${deployment.primary_equipment.code} is ${deployment.status}; you cannot ${action} now.`);
  }
}

function notBefore(occurredAt: string, earlier: string | undefined, what: string, field = "occurred_at"): void {
  if (earlier && Date.parse(occurredAt) < Date.parse(earlier)) {
    sequence(`This cannot be before ${what} (${harareClock(earlier)}).`, field);
  }
}

function addEvent(
  ctx: MockContext,
  deployment: Deployment,
  kind: DeploymentEvent["kind"],
  occurredAt: string,
  user: AuthedUser,
  payload: Record<string, unknown> = {},
): void {
  ctx.db().events.push({
    id: ctx.newId("ev"),
    deployment_id: deployment.id,
    kind,
    occurred_at: occurredAt,
    recorded_at: ctx.clock().toISOString(),
    source: "manual",
    reported_by_name: user.person.name,
    camera_observation_id: null,
    payload,
  });
}

/** Raw finish body: the measurement rule is checked by hand to answer MEASUREMENT_REQUIRED_OR_REASON. */
const FinishBody = z.object({
  occurred_at: z.iso.datetime({ offset: true }),
  measurement: z.unknown().optional(),
});
const MeasurementShape = z.object({
  status: z.enum(["measured", "not_yet_available", "not_measurable"]).optional(),
  quantity: z.number().nonnegative().optional(),
  unit: z.enum(["t", "m3"]).optional(),
  method: z.string().optional(),
  reason_if_missing: z.string().optional(),
});

/** INV-10: either (quantity + unit + method) or (status + reason). */
function checkMeasurement(raw: unknown): Omit<Measurement, "measured_by_name"> {
  const parsed = MeasurementShape.safeParse(raw ?? {});
  const m = parsed.success ? parsed.data : {};
  const errors: FieldError[] = [];
  const blank = (v: string | undefined) => v === undefined || v.trim() === "";
  if (!parsed.success || raw == null || m.status === undefined) {
    errors.push({ field: "measurement.status", message: "Say whether the output was measured" });
  } else if (m.status === "measured") {
    if (m.quantity === undefined) errors.push({ field: "measurement.quantity", message: "Enter the measured quantity" });
    if (m.unit === undefined) errors.push({ field: "measurement.unit", message: "Choose a unit" });
    if (blank(m.method)) errors.push({ field: "measurement.method", message: "Say how it was measured" });
  } else if (blank(m.reason_if_missing)) {
    errors.push({ field: "measurement.reason_if_missing", message: "Explain why there is no measurement" });
  }
  if (errors.length > 0) {
    throw problem("MEASUREMENT_REQUIRED_OR_REASON", "Give the measured quantity with unit and method, or a reason it was not measured.", errors);
  }
  return m.status === "measured"
    ? { status: "measured", quantity: m.quantity, unit: m.unit, method: m.method?.trim(), reason_if_missing: null }
    : { status: m.status ?? "not_yet_available", quantity: null, unit: null, method: null, reason_if_missing: m.reason_if_missing?.trim() };
}

export function deploymentHandlers(r: Router): HttpHandler[] {
  const withDeployment = (req: AuthedRouteRequest) => {
    const db = req.ctx.db();
    const id = req.params.id ?? "";
    const deployment = findDeployment(db, req.user, id);
    // Acting on a deployment needs its section, even for viewers who can read it (INV-20).
    assertSection(db, req.user, deployment.section_id);
    return { db, deployment };
  };

  return [
    r.get("/deployments", { permission: "deployment.view" }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const shiftId = url.searchParams.get("shift_id");
      const sectionId = url.searchParams.get("section_id");
      const status = url.searchParams.get("status");
      if (status !== null && !DeploymentStatus.safeParse(status).success) {
        throw problem("VALIDATION_ERROR", "Unknown status.", [{ field: "status", message: "Unknown status" }]);
      }
      if (sectionId !== null && user.person.role !== "employee" && !canSeeSection(user, sectionId)) {
        assertSection(db, user, sectionId);
      }
      const items = db.deployments
        .filter((d) => canSeeDeployment(user, d))
        .filter((d) => (shiftId === null || d.shift_id === shiftId) && (sectionId === null || d.section_id === sectionId))
        .filter((d) => status === null || d.status === status)
        .sort((a, b) => a.planned_start_at.localeCompare(b.planned_start_at));
      return ok(paginate(items, url));
    }),

    r.get("/deployments/:id", { permission: "deployment.view" }, ({ ctx, params, user }) =>
      ok(findDeployment(ctx.db(), user, params.id ?? "")),
    ),

    r.get("/deployments/:id/timeline", { permission: "deployment.view" }, ({ ctx, params, user }) => {
      const deployment = findDeployment(ctx.db(), user, params.id ?? "");
      return ok(timelineOf(ctx.db(), deployment.id));
    }),

    r.get("/deployments/:id/estimates", { permission: "deployment.view" }, ({ ctx, params, user }) => {
      const deployment = findDeployment(ctx.db(), user, params.id ?? "");
      return ok(computeEstimates(ctx.db(), deployment, ctx.clock()));
    }),

    /* ------------------------------------- release ---------------------------------------- */
    r.post("/deployments", { permission: "deployment.release" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(ReleaseDeploymentRequest, body);
      assertSection(db, user, input.section_id);

      const invalid: FieldError[] = [];
      const shift = db.shifts.find((s) => s.id === input.shift_id);
      if (!shift) invalid.push({ field: "shift_id", message: "No such shift" });
      else if (!shift.section_ids.includes(input.section_id)) invalid.push({ field: "section_id", message: "This section is not in the shift" });
      const primary = db.equipment.find((e) => e.id === input.primary_equipment_id);
      if (!primary) invalid.push({ field: "primary_equipment_id", message: "No such machine" });
      else {
        const blocked = prestartProblem(db, primary.id, primary.code, ctx.clock());
        if (blocked) invalid.push({ field: "primary_equipment_id", message: blocked });
      }
      // CQ-39: the work area must be one of the site's work-area geofences.
      const workArea = input.work_area_id ? db.geofences.find((g) => g.id === input.work_area_id && g.kind === "work_area") : undefined;
      // ADD-43: release waits for the ore grading of its work area, so a work area is required.
      if (!input.work_area_id) invalid.push({ field: "work_area_id", message: "Choose the work area" });
      else if (!workArea) invalid.push({ field: "work_area_id", message: "Choose one of the site's work areas" });
      const supports = input.support_equipment_ids.map((id, i) => {
        const machine = db.equipment.find((e) => e.id === id);
        if (!machine) invalid.push({ field: `support_equipment_ids[${i}]`, message: "No such machine" });
        else if (id === input.primary_equipment_id) invalid.push({ field: `support_equipment_ids[${i}]`, message: "Already the main machine" });
        else if (input.support_equipment_ids.indexOf(id) !== i) invalid.push({ field: `support_equipment_ids[${i}]`, message: "Listed twice" });
        else {
          // ADD-07: support machines (loader, tippers) need their own passed pre-start check too.
          const blocked = prestartProblem(db, machine.id, machine.code, ctx.clock());
          if (blocked) invalid.push({ field: `support_equipment_ids[${i}]`, message: blocked });
        }
        return machine;
      });
      const operator = db.people.find((p) => p.id === input.operator_id && p.role === "employee");
      if (!operator) invalid.push({ field: "operator_id", message: "No such operator" });
      if (Date.parse(input.planned_finish_at) <= Date.parse(input.planned_start_at)) {
        invalid.push({ field: "planned_finish_at", message: "Finish must be after start" });
      }
      const snapshot = primary
        ? db.profiles
            .filter((p) => p.equipment_id === primary.id && Date.parse(p.valid_from) <= ctx.clock().getTime())
            .sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0]
        : undefined;
      if (primary && !snapshot) invalid.push({ field: "primary_equipment_id", message: `No operating figures for ${primary.code}` });
      if (snapshot && input.fuel_at_release_l > snapshot.tank_capacity_l) {
        invalid.push({ field: "fuel_at_release_l", message: `More than the ${snapshot.tank_capacity_l} L tank` });
      }
      if (invalid.length > 0 || !primary || !operator || !snapshot) {
        throw problem("VALIDATION_ERROR", "Check the highlighted fields.", invalid);
      }

      // ADD-43: no release to a work area the geologist has not graded for that day.
      const releaseDate = harareDate(new Date(input.planned_start_at));
      if (workArea && !gradingOf(db, workArea.id, releaseDate)) {
        const message = `${workArea.name} has no ore grading for ${releaseDate}: enter the geologist's grading first`;
        throw problem("ORE_GRADE_REQUIRED", message, [{ field: "work_area_id", message }]);
      }

      // INV-06: a machine or operator in an active deployment cannot be booked again.
      const conflicts: FieldError[] = [];
      const holders = db.deployments.filter((d) => overlapsActiveBooking(d, input.planned_finish_at));
      const describe = (d: Deployment) =>
        `in deployment ${d.id} (${db.sections.find((s) => s.id === d.section_id)?.name ?? d.section_id}, ${d.status}) until it returns`;
      const machineFields: [string, string][] = [
        ["primary_equipment_id", primary.id],
        ...input.support_equipment_ids.map((id, i): [string, string] => [`support_equipment_ids[${i}]`, id]),
      ];
      for (const [field, equipmentId] of machineFields) {
        const holder = holders.find((d) => bookedEquipmentIds(d).includes(equipmentId));
        const code = db.equipment.find((e) => e.id === equipmentId)?.code ?? equipmentId;
        if (holder) conflicts.push({ field, message: `${code} is ${describe(holder)}` });
      }
      const operatorHolder = holders.find((d) => d.operator.id === operator.id);
      if (operatorHolder) conflicts.push({ field: "operator_id", message: `${operator.name} is ${describe(operatorHolder)}` });
      if (conflicts.length > 0) {
        throw problem("BOOKING_CONFLICT", conflicts.map((c) => c.message).join("; "), conflicts);
      }

      const deployment: Deployment = {
        id: ctx.newId("dep"),
        shift_id: input.shift_id,
        section_id: input.section_id,
        primary_equipment: { id: primary.id, code: primary.code },
        operator: { id: operator.id, name: operator.name },
        support_equipment: supports.flatMap((m) =>
          m ? [{ id: m.id, code: m.code, role: m.category === "loader" ? "loader" : m.category === "tipper" ? "truck" : m.category }] : [],
        ),
        support_unavailable_reason: input.support_unavailable_reason ?? null,
        status: "released",
        planned_start_at: input.planned_start_at,
        planned_finish_at: input.planned_finish_at,
        one_way_distance_km: input.one_way_distance_km,
        planned_working_h: input.planned_working_h,
        planned_idle_h: input.planned_idle_h,
        fuel_at_release_l: input.fuel_at_release_l,
        fuel_check_method: input.fuel_check_method,
        departure_alert_after_min: input.departure_alert_after_min,
        low_fuel_warning_margin_l: input.low_fuel_warning_margin_l,
        cancel_reason: null,
        work_area: workArea ? { id: workArea.id, name: workArea.name } : null,
        supervisor_expected_t: input.expected_output_t ?? null,
        snapshot: { ...snapshot }, // INV-05: frozen copy; later profile changes do not touch it
      };
      db.deployments.push(deployment);
      for (const id of bookedEquipmentIds(deployment)) {
        const machine = db.equipment.find((e) => e.id === id);
        if (machine) machine.status = "deployed";
      }
      addEvent(ctx, deployment, "released", ctx.clock().toISOString(), user);
      return created(deployment);
    }),

    /* ---------------------------------- operator change ----------------------------------- */
    r.get("/deployments/:id/operators", { permission: "deployment.view" }, ({ ctx, params, user }) => {
      const deployment = findDeployment(ctx.db(), user, params.id ?? "");
      return ok(operatorPeriods(ctx.db(), deployment));
    }),

    // ADD-76: a new operator takes over mid-shift. The original operator and the handover time stay
    // (an operator_changed event); nothing is overwritten in the history (INV-01/02).
    r.post("/deployments/:id/operator-change", { permission: "deployment.actions" }, (req) => {
      const { db, deployment } = withDeployment(req);
      const input = parseBody(ChangeOperatorRequest, req.body);
      requireStatus(deployment, ["released", "departed", "working", "paused"], "change the operator");
      assertNotFuture(req.ctx, input.occurred_at, "occurred_at");
      const periods = operatorPeriods(db, deployment);
      notBefore(input.occurred_at, periods.at(-1)?.from, periods.length > 1 ? "the last operator change" : "the release");
      const operator = db.people.find((p) => p.id === input.operator_id && p.role === "employee");
      if (!operator) throw problem("VALIDATION_ERROR", "No such operator.", [{ field: "operator_id", message: "No such operator" }]);
      if (operator.id === deployment.operator.id) throw problem("VALIDATION_ERROR", "That is the current operator.", [{ field: "operator_id", message: `${operator.name} already operates it` }]);
      // INV-06: the new operator must not be booked on another active deployment.
      const holder = db.deployments.find((d) => d.id !== deployment.id && ACTIVE_STATUSES.includes(d.status) && d.operator.id === operator.id);
      if (holder) {
        const message = `${operator.name} is in deployment ${holder.id} (${holder.primary_equipment.code}, ${holder.status}) until it returns`;
        throw problem("BOOKING_CONFLICT", message, [{ field: "operator_id", message }]);
      }
      const change: OperatorChange = { from: deployment.operator, to: { id: operator.id, name: operator.name }, reason: input.reason.trim() };
      addEvent(req.ctx, deployment, "operator_changed", new Date(input.occurred_at).toISOString(), req.user, { ...change });
      deployment.operator = change.to;
      return ok(deployment);
    }),

    /* -------------------------------------- cancel ---------------------------------------- */
    r.post("/deployments/:id/cancel", { permission: "deployment.actions" }, (req) => {
      const { db, deployment } = withDeployment(req);
      const input = parseBody(CancelDeploymentRequest, req.body);
      // INV-08: only an undeparted release can be cancelled.
      if (deployment.status !== "released") {
        sequence(
          deployment.status === "cancelled"
            ? "This deployment is already cancelled."
            : `${deployment.primary_equipment.code} has already departed; it cannot be cancelled.`,
        );
      }
      deployment.status = "cancelled";
      deployment.cancel_reason = input.reason.trim();
      addEvent(req.ctx, deployment, "cancelled", req.ctx.clock().toISOString(), req.user, { reason: deployment.cancel_reason });
      freeBookings(db, deployment);
      return ok(deployment);
    }),

    /* -------------------------------------- depart ---------------------------------------- */
    r.post("/deployments/:id/depart", { permission: "deployment.actions" }, (req) => {
      const { db, deployment } = withDeployment(req);
      const input = parseBody(DepartDeploymentRequest, req.body);
      assertNotFuture(req.ctx, input.occurred_at, "occurred_at");
      const departures = eventsOf(db, deployment.id, "departed");
      // INV-02: a manual departure may be added beside a camera/GPS one, but only once.
      if (deployment.status === "departed" && departures.some((e) => e.source === "manual")) {
        sequence("A manual departure is already recorded for this deployment.");
      }
      requireStatus(deployment, ["released", "departed"], "record a departure");
      notBefore(input.occurred_at, eventsOf(db, deployment.id, "released")[0]?.occurred_at, "the release");
      addEvent(req.ctx, deployment, "departed", input.occurred_at, req.user, input.note ? { note: input.note } : {});
      deployment.status = "departed";
      return ok(deployment);
    }),

    /* --------------------------------------- start ---------------------------------------- */
    r.post("/deployments/:id/start", { permission: "deployment.actions" }, (req) => {
      const { db, deployment } = withDeployment(req);
      const input = parseBody(OccurredAtRequest, req.body);
      assertNotFuture(req.ctx, input.occurred_at, "occurred_at");
      if (deployment.status === "released") sequence("Record the departure before work starts.", "occurred_at");
      requireStatus(deployment, ["departed"], "start work");
      // INV-07: work cannot start before departure.
      notBefore(input.occurred_at, eventsOf(db, deployment.id, "departed")[0]?.occurred_at, "the departure");
      addEvent(req.ctx, deployment, "work_started", input.occurred_at, req.user);
      deployment.status = "working";
      return ok(deployment);
    }),

    /* -------------------------------------- pauses ---------------------------------------- */
    r.post("/deployments/:id/pauses", { permission: "deployment.actions" }, (req) => {
      const { db, deployment } = withDeployment(req);
      const input = parseBody(StartPauseRequest, req.body); // INV-12: reason + engine state required
      assertNotFuture(req.ctx, input.started_at, "started_at");
      requireStatus(deployment, ["working"], "pause");
      const lastResume = eventsOf(db, deployment.id, "resumed").at(-1)?.occurred_at;
      notBefore(input.started_at, eventsOf(db, deployment.id, "work_started")[0]?.occurred_at, "work start", "started_at");
      notBefore(input.started_at, lastResume, "the last resume", "started_at");
      const pause: Pause = {
        id: req.ctx.newId("pse"),
        deployment_id: deployment.id,
        reason: input.reason.trim(),
        engine_running: input.engine_running,
        started_at: input.started_at,
        ended_at: null,
      };
      db.pauses.push(pause);
      addEvent(req.ctx, deployment, "paused", input.started_at, req.user, {
        pause_id: pause.id,
        reason: pause.reason,
        engine_running: pause.engine_running,
      });
      deployment.status = "paused";
      return created(pause);
    }),

    r.post("/deployments/:id/pauses/:pid/end", { permission: "deployment.actions" }, (req) => {
      const { db, deployment } = withDeployment(req);
      const input = parseBody(EndPauseRequest, req.body);
      assertNotFuture(req.ctx, input.ended_at, "ended_at");
      const pause = db.pauses.find((p) => p.id === req.params.pid && p.deployment_id === deployment.id);
      if (!pause) throw notFound("Pause");
      if (pause.ended_at !== null) sequence("This pause has already ended.");
      requireStatus(deployment, ["paused"], "resume");
      notBefore(input.ended_at, pause.started_at, "the start of the pause", "ended_at");
      pause.ended_at = input.ended_at;
      addEvent(req.ctx, deployment, "resumed", input.ended_at, req.user, { pause_id: pause.id });
      deployment.status = "working";
      return ok(pause);
    }),

    /* ------------------------------------ fuel added -------------------------------------- */
    r.post("/deployments/:id/fuel-added", { permission: "deployment.actions" }, (req) => {
      const { db, deployment } = withDeployment(req);
      const input = parseBody(FuelAddedRequest, req.body);
      assertNotFuture(req.ctx, input.occurred_at, "occurred_at");
      requireStatus(deployment, ["departed", "working", "paused", "finished"], "record fuel added");
      notBefore(input.occurred_at, eventsOf(db, deployment.id, "departed")[0]?.occurred_at, "the departure");
      // ADD-58 (CQ-71): a top-up during a job is only recorded within the machine's plan for the day
      // plus what the Boss approved; beyond it, a fuel request goes to the Boss first.
      const date = harareDate(new Date(input.occurred_at));
      const machineDeployments = new Set(db.deployments.filter((d) => d.primary_equipment.id === deployment.primary_equipment.id).map((d) => d.id));
      const toppedUp = db.events
        .filter((e) => e.kind === "fuel_added" && machineDeployments.has(e.deployment_id) && harareDate(new Date(e.occurred_at)) === date)
        .reduce((sum, e) => sum + (typeof e.payload.litres === "number" ? e.payload.litres : 0), 0);
      assertFuelAllowed(db, deployment.primary_equipment, date, input.litres, toppedUp);
      addEvent(req.ctx, deployment, "fuel_added", input.occurred_at, req.user, { litres: input.litres, note: input.note });
      return ok(deployment);
    }),

    /* -------------------------------------- finish ---------------------------------------- */
    r.post("/deployments/:id/finish", { permission: "deployment.actions" }, (req) => {
      const { db, deployment } = withDeployment(req);
      const input = parseBody(FinishBody, req.body);
      const measurement = checkMeasurement(input.measurement);
      assertNotFuture(req.ctx, input.occurred_at, "occurred_at");
      if (deployment.status === "paused") sequence("End the pause before finishing.");
      requireStatus(deployment, ["working"], "finish");
      notBefore(input.occurred_at, eventsOf(db, deployment.id, "work_started")[0]?.occurred_at, "work start");
      notBefore(input.occurred_at, eventsOf(db, deployment.id, "resumed").at(-1)?.occurred_at, "the last resume");
      const stored: Measurement = {
        ...measurement,
        measured_by_name: measurement.status === "measured" ? req.user.person.name : null,
      };
      db.measurements[deployment.id] = stored;
      addEvent(req.ctx, deployment, "finished", input.occurred_at, req.user, { measurement: stored });
      deployment.status = "finished";
      return ok(deployment);
    }),

    /* ------------------------------ output recorded later (ADD-08) ------------------------ */
    r.post("/deployments/:id/measurement", { permission: "deployment.actions" }, (req) => {
      const { db, deployment } = withDeployment(req);
      const input = parseBody(z.object({ measurement: z.unknown() }), req.body);
      const measurement = checkMeasurement(input.measurement);
      if (measurement.status === "not_yet_available") {
        throw problem("MEASUREMENT_REQUIRED_OR_REASON", "Enter the measurement, or say it cannot be measured.", [
          { field: "measurement.status", message: "Already recorded" },
        ]);
      }
      requireStatus(deployment, ["finished", "returned"], "record the output");
      if (db.measurements[deployment.id]?.status !== "not_yet_available") {
        sequence("The output is already recorded. Request a correction to change it.");
      }
      db.measurements[deployment.id] = { ...measurement, measured_by_name: measurement.status === "measured" ? req.user.person.name : null };
      return ok(deployment);
    }),

    /* -------------------------------------- return ---------------------------------------- */
    r.post("/deployments/:id/return", { permission: "deployment.actions" }, (req) => {
      const { db, deployment } = withDeployment(req);
      const input = parseBody(OccurredAtRequest, req.body);
      assertNotFuture(req.ctx, input.occurred_at, "occurred_at");
      if (["departed", "working", "paused"].includes(deployment.status)) {
        sequence("Record the finish before the return.", "occurred_at");
      }
      requireStatus(deployment, ["finished"], "record the return");
      // INV-07: return cannot be before finish.
      notBefore(input.occurred_at, eventsOf(db, deployment.id, "finished")[0]?.occurred_at, "the finish");
      addEvent(req.ctx, deployment, "returned", input.occurred_at, req.user);
      deployment.status = "returned";
      freeBookings(db, deployment);
      return ok(deployment);
    }),
  ];
}

/** Used by the CSV report and overview. */
export function firstEventAt(db: MockDb, deploymentId: string, kind: DeploymentEvent["kind"]): string | undefined {
  return eventsOf(db, deploymentId, kind)[0]?.occurred_at;
}

export function departureSources(db: MockDb, deploymentId: string): string {
  return eventsOf(db, deploymentId, "departed")
    .map((e) => `${e.source}${e.reported_by_name ? ` by ${e.reported_by_name}` : ""} ${harareClock(e.occurred_at)}`)
    .join(" | ");
}

export { harareClock };
