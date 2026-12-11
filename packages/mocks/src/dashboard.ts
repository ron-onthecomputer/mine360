/**
 * Mock of the command dashboard (CONTRACT-PROPOSAL CQ-31, docs/role-scope.md §1.1). Every figure
 * the dashboard shows is computed here, never in the apps (claude.md §4). Estimates keep their
 * kind and assumptions (INV-11); a missing measurement stays null (INV-10); forecasts are only
 * available while work goes on with a healthy camera (INV-14/15).
 */
import {
  addMoney,
  isPositiveMoney,
  zeroMoney,
  type AttentionItem,
  type DashboardFuelRow,
  type DashboardMachine,
  type DashboardMachineState,
  type DashboardSummary,
  type Deployment,
  type DeploymentEstimates,
  type EstimateKind,
  type EstimateValue,
} from "@mine360/schemas";
import { isSiteWide } from "./auth";
import { addMinutes, harareDate, harareDayBounds } from "./clock";
import { computeEstimates, workedHours } from "./estimates";
import { canSeeDeployment, canSeeSection } from "./helpers";
import { currentShiftOf, shiftOnDateOf } from "./handlers/shifts";
import type { AuthedUser, MockDb } from "./types";

const round = (v: number) => Math.round(v * 100) / 100;
const ACTIVE: Deployment["status"][] = ["released", "departed", "working", "paused", "finished"];

function sumEstimate(kind: EstimateKind, parts: { code: string; value: EstimateValue }[], unit: string, missing: string): EstimateValue {
  const available = parts.filter((p) => p.value.available && p.value.value !== null);
  const simulated = parts.some((p) => p.value.simulated);
  if (available.length === 0) {
    const reasons = [...new Set(parts.flatMap((p) => p.value.assumptions.slice(0, 1).map((a) => `${p.code}: ${a}`)))];
    return { kind, value: null, unit, assumptions: reasons.length > 0 ? reasons : [missing], available: false, simulated };
  }
  return {
    kind,
    value: round(available.reduce((s, p) => s + (p.value.value ?? 0), 0)),
    unit,
    assumptions: available.map((p) => `${p.code}: ${p.value.value} ${unit}`),
    available: true,
    simulated,
  };
}

/** Scope: site-wide roles see everything; others their sections; an explicit section narrows it. */
function inScope(user: AuthedUser, sectionId: string | undefined) {
  return (s: string | null | undefined) => !!s && canSeeSection(user, s) && (!sectionId || s === sectionId);
}

/** #2: working hours left before the fuel reaches the low-fuel threshold (an estimate). */
function fuelHours(d: Deployment, row: DashboardFuelRow | undefined): number | null {
  const rate = d.snapshot.working_fuel_l_per_h;
  if (!row || row.remaining_l.value === null || rate <= 0) return null;
  return Math.max(0, (row.remaining_l.value - (row.low_fuel_threshold_l.value ?? 0)) / rate);
}

/**
 * Forecast for the next `hours`, from the observed cycle rate of each machine at work (SCP-03).
 * #2: it runs past the planned finish and stops only where the fuel reaches the low-fuel threshold.
 */
function forecastFor(
  db: MockDb,
  items: { d: Deployment; e: DeploymentEstimates }[],
  hours: number,
  now: Date,
  fuel: Map<string, DashboardFuelRow>,
): EstimateValue {
  const parts: string[] = [];
  const blockers: string[] = [];
  let total = 0;
  let simulated = false;
  for (const { d, e } of items) {
    if (d.status !== "working" && d.status !== "paused") continue;
    const f = e.output.forecast_t;
    simulated ||= Boolean(f.simulated);
    const startedAt = db.events.filter((ev) => ev.deployment_id === d.id && ev.kind === "work_started").map((ev) => ev.occurred_at).sort()[0];
    const camera = e.output.camera_estimate_t;
    if (!f.available || !startedAt || camera.value === null) {
      blockers.push(`${d.primary_equipment.code}: ${f.assumptions[0] ?? "Not available"}`);
      continue;
    }
    const elapsed = workedHours(db, d, startedAt, now.toISOString());
    const ratePerH = elapsed > 0 ? camera.value / elapsed : 0;
    const fuelH = fuelHours(d, fuel.get(d.id));
    const used = fuelH === null ? hours : Math.min(hours, fuelH);
    total += ratePerH * used;
    const limit =
      fuelH === null
        ? "fuel not estimable, no limit applied"
        : fuelH < hours
          ? `limited by fuel: ~${round(fuelH)} h to the low-fuel threshold`
          : `fuel lasts ~${round(fuelH)} h`;
    parts.push(`${d.primary_equipment.code}: ${round(ratePerH)} t/h observed × ${round(used)} h (${limit})`);
  }
  if (parts.length === 0) {
    return {
      kind: "forecast",
      value: null,
      unit: "t",
      assumptions: blockers.length > 0 ? blockers : ["No machine is working now"],
      available: false,
      simulated,
    };
  }
  return {
    kind: "forecast",
    value: round(total),
    unit: "t",
    assumptions: [...parts, ...blockers, `Next ${hours} h`, "Forecast: an estimate from observed cycles, not a measurement"],
    available: true,
    simulated,
  };
}

/** Remaining fuel now and the time it reaches the low-fuel threshold (SCP-05, estimates). */
export function fuelRow(db: MockDb, d: Deployment, e: DeploymentEstimates, now: Date): DashboardFuelRow {
  const s = d.snapshot;
  const events = db.events.filter((ev) => ev.deployment_id === d.id);
  const added = events.filter((ev) => ev.kind === "fuel_added").reduce((sum, ev) => sum + (typeof ev.payload.litres === "number" ? ev.payload.litres : 0), 0);
  const received = db.fuelRequests
    .filter((r) => r.deployment_id === d.id && r.received)
    .reduce((sum, r) => sum + (r.received?.litres ?? 0), 0);
  const departed = events.some((ev) => ev.kind === "departed");
  const startedAt = events.filter((ev) => ev.kind === "work_started").map((ev) => ev.occurred_at).sort()[0];
  const finishedAt = events.filter((ev) => ev.kind === "finished").map((ev) => ev.occurred_at).sort()[0];
  const worked = startedAt ? workedHours(db, d, startedAt, finishedAt ?? now.toISOString()) : 0;
  const travel = departed ? d.one_way_distance_km * s.travel_fuel_l_per_km : 0;
  const working = worked * s.working_fuel_l_per_h;
  const remaining = round(d.fuel_at_release_l + added + received - travel - working);
  const threshold = e.fuel.low_fuel_threshold_l;
  const thresholdL = threshold.value ?? 0;
  const assumptions = [
    `${d.fuel_at_release_l} L at release (${d.fuel_check_method})`,
    ...(added + received > 0 ? [`+ ${added + received} L added or received in the field`] : []),
    ...(departed ? [`− ${round(travel)} L travel out (${d.one_way_distance_km} km × ${s.travel_fuel_l_per_km} L/km)`] : []),
    ...(worked > 0 ? [`− ${round(working)} L working (${round(worked)} h × ${s.working_fuel_l_per_h} L/h)`] : []),
    "Estimate from the frozen operating figures: check the gauge before relying on it",
  ];
  let refuelBy: string | null = null;
  const refuelAssumptions: string[] = [];
  if (d.status === "working" && s.working_fuel_l_per_h > 0) {
    const hoursLeft = Math.max(0, (remaining - thresholdL - d.low_fuel_warning_margin_l) / s.working_fuel_l_per_h);
    refuelBy = addMinutes(now.toISOString(), Math.round(hoursLeft * 60));
    refuelAssumptions.push(
      `(${remaining} L − ${thresholdL} L low-fuel threshold − ${d.low_fuel_warning_margin_l} L margin) ÷ ${s.working_fuel_l_per_h} L/h`,
      "Estimate: assumes the machine keeps working at its normal rate",
    );
  } else {
    refuelAssumptions.push("Predicted only while the machine is working");
  }
  return {
    deployment_id: d.id,
    equipment_code: d.primary_equipment.code,
    remaining_l: { kind: "expected", value: remaining, unit: "L", assumptions, available: true },
    low_fuel_threshold_l: threshold,
    refuel_by_at: refuelBy,
    refuel_assumptions: refuelAssumptions,
    low: remaining <= thresholdL + d.low_fuel_warning_margin_l,
  };
}

export function computeDashboard(
  db: MockDb,
  user: AuthedUser,
  opts: { date: string; hours: number; sectionId?: string; now: Date },
): DashboardSummary {
  const { date, hours, sectionId, now } = opts;
  const scoped = inScope(user, sectionId);
  const { from, to } = harareDayBounds(date);
  const inDay = (iso: string) => iso >= from && iso < to;
  const nowIso = now.toISOString();
  const running = date === harareDate(now) ? currentShiftOf(db, now) : null;
  const shift = running?.date === date ? running : shiftOnDateOf(db, date);

  const deployments = db.deployments.filter(
    (d) => d.status !== "cancelled" && canSeeDeployment(user, d) && scoped(d.section_id) && inDay(d.planned_start_at),
  );
  const estimated = deployments.map((d) => ({ d, e: computeEstimates(db, d, now) }));
  const part = (pick: (e: DeploymentEstimates) => EstimateValue) =>
    estimated.map(({ d, e }) => ({ code: d.primary_equipment.code, value: pick(e) }));

  /* ------------------------------------- machines ---------------------------------------- */
  const openBreakdowns = db.problemReports.filter((p) => p.status === "open" && (p.kind === "breakdown" || p.kind === "safety_stop"));
  const machines: DashboardMachine[] = db.equipment
    .filter((m) => scoped(m.section_id) || deployments.some((d) => d.primary_equipment.id === m.id))
    .map((m) => {
      const todays = deployments.filter((d) => d.primary_equipment.id === m.id || d.support_equipment.some((s) => s.id === m.id));
      const active = todays.find((d) => ACTIVE.includes(d.status));
      const latest = active ?? [...todays].sort((a, b) => b.planned_start_at.localeCompare(a.planned_start_at))[0];
      const tracker = db.platform.devices.find((d) => d.kind === "gps_tracker" && d.name === `Tracker ${m.code}`);
      const breakdown = openBreakdowns.find((p) => p.equipment_id === m.id);
      let state: DashboardMachineState = "off";
      let reason: string | null = null;
      if (breakdown) {
        state = "broken";
        reason = breakdown.description;
      } else if (tracker?.status === "stale") {
        state = "stale";
        reason = "GPS tracker not reporting";
      } else if (active) {
        const departed = db.events.some((ev) => ev.deployment_id === active.id && ev.kind === "departed");
        const pause = db.pauses.find((p) => p.deployment_id === active.id && !p.ended_at);
        const alertAt = addMinutes(active.planned_start_at, active.departure_alert_after_min);
        if (active.status === "released" && !departed && nowIso > alertAt) {
          state = "delayed";
          reason = `Released, not departed ${active.departure_alert_after_min} min after the planned start`;
        } else if (pause && Date.parse(nowIso) - Date.parse(pause.started_at) > db.settings.operating_rules.pause_delay_after_min * 60_000) {
          state = "delayed";
          reason = `Paused over ${db.settings.operating_rules.pause_delay_after_min} min: ${pause.reason}`;
        } else if (active.status === "working") state = "working";
        else if (active.status === "departed" || active.status === "finished") state = "travelling";
        else state = "idle";
      }
      return {
        equipment_id: m.id,
        code: m.code,
        category: m.category,
        section_id: m.section_id,
        state,
        reason,
        deployment_id: latest?.id ?? null,
        deployment_status: latest?.status ?? null,
        operator_name: latest?.primary_equipment.id === m.id ? latest.operator.name : null,
      };
    })
    .sort((a, b) => a.code.localeCompare(b.code));
  const counts = { working: 0, idle: 0, travelling: 0, delayed: 0, broken: 0, off: 0, stale: 0 } satisfies Record<DashboardMachineState, number>;
  for (const m of machines) counts[m.state] += 1;

  /* -------------------------------------- cameras ---------------------------------------- */
  const codes = new Set(machines.map((m) => m.code));
  const cameras = db.cameras.filter((c) => !sectionId || !c.assigned_equipment_code || codes.has(c.assigned_equipment_code));
  const depIds = new Set(deployments.map((d) => d.id));
  const todaysObs = db.observations.filter((o) => inDay(o.observed_at) && (o.deployment_id ? depIds.has(o.deployment_id) : !sectionId));

  /* ---------------------------------------- fuel ----------------------------------------- */
  const fuelRows = estimated.filter(({ d }) => ACTIVE.includes(d.status)).map(({ d, e }) => fuelRow(db, d, e, now));

  /* ------------------------------------- attendance -------------------------------------- */
  const crew = shift
    ? db.people.filter((p) => p.role === "employee" && p.section_ids.some((s) => shift.section_ids.includes(s) && scoped(s)))
    : [];
  const attendance = { expected: crew.length, present: 0, late: 0, absent: 0, leave: 0, unmarked: 0 };
  for (const worker of crew) {
    const row = db.attendance.find((a) => a.shift_id === shift?.id && a.employee_id === worker.id);
    if (!row?.status) attendance.unmarked += 1;
    else attendance[row.status] += 1;
  }

  /* ---------------------------------------- cash ----------------------------------------- */
  let cash: DashboardSummary["cash"] = null;
  if (user.permissions.includes("cash.view")) {
    const requests = db.cashRequests.filter((c) => scoped(c.section_id));
    const waiting = requests.filter((c) => c.state === "requested");
    cash = {
      awaiting_approval_count: waiting.length,
      awaiting_approval: waiting.filter((c) => c.amount.currency === "USD").reduce((s, c) => addMoney(s, c.amount), zeroMoney("USD")),
      missing_receipts_count: requests.filter((c) => (c.state === "released" || c.state === "partially_accounted") && isPositiveMoney(c.unexplained)).length,
      unexplained: requests.filter((c) => c.unexplained.currency === "USD").reduce((s, c) => addMoney(s, c.unexplained), zeroMoney("USD")),
    };
  }

  /* -------------------------------------- attention -------------------------------------- */
  const siteWide = !sectionId && isSiteWide(user.person);
  const mentionsScope = (text: string) => [...codes].some((c) => text.includes(c));
  const attention: AttentionItem[] = [];
  for (const n of db.notifications) {
    if (n.acked_at || n.severity === "info" || !inDay(n.created_at)) continue;
    if (!siteWide && !mentionsScope(`${n.title} ${n.body}`) && !n.kind.startsWith("safety")) continue;
    attention.push({
      id: `att_${n.id}`,
      severity: n.severity === "critical" ? "critical" : "warning",
      kind: n.kind,
      title: n.title,
      detail: n.body,
      link: n.link ?? null,
      notification_id: n.id,
      section_id: null,
      occurred_at: n.created_at,
    });
  }
  for (const m of machines.filter((x) => x.state === "delayed" || x.state === "broken")) {
    if (attention.some((a) => a.title.includes(m.code) && a.kind === (m.state === "broken" ? "breakdown" : "late_departure"))) continue;
    attention.push({
      id: `att_machine_${m.equipment_id}`,
      severity: "warning",
      kind: m.state === "broken" ? "breakdown" : "late_departure",
      title: m.state === "broken" ? `${m.code} is broken down` : `${m.code} is delayed`,
      detail: m.reason ?? "",
      link: m.deployment_id ? `/deployments/${m.deployment_id}` : "/map",
      notification_id: null,
      section_id: m.section_id,
      occurred_at: nowIso,
    });
  }
  // ADD-19: a machine that moves without a confirmed driver (the release's operator or the worker
  // given it on the crew list). Who is really in the cab needs a cab sensor (hardware).
  if (shift) {
    for (const m of machines.filter((x) => x.state === "working" || x.state === "travelling")) {
      const active = deployments.find((d) => d.primary_equipment.id === m.equipment_id && ACTIVE.includes(d.status));
      const given = db.crewAssignments.find((a) => a.shift_id === shift.id && a.equipment?.id === m.equipment_id);
      let detail: string;
      if (active) {
        if (db.assignmentConfirmations[active.id]) continue;
        detail = `${active.operator.name} has not confirmed the assignment.`;
      } else if (given) {
        if (given.confirmed_at) continue;
        detail = `Given to ${db.people.find((p) => p.id === given.employee_id)?.name ?? "a worker"} on the crew list, not confirmed yet.`;
      } else {
        detail = "Nobody has this machine on the crew list.";
      }
      attention.push({
        id: `att_driver_${m.equipment_id}`,
        severity: "warning",
        kind: "unconfirmed_driver",
        title: `${m.code} is moving without a confirmed driver`,
        detail: `${detail} Who is in the cab needs a cab sensor (hardware).`,
        link: "/shift/crew",
        notification_id: null,
        section_id: m.section_id,
        occurred_at: nowIso,
      });
    }
  }
  for (const row of fuelRows.filter((r) => r.low)) {
    attention.push({
      id: `att_fuel_${row.deployment_id}`,
      severity: "critical",
      kind: "low_fuel",
      title: `${row.equipment_code} near its low-fuel threshold (estimate)`,
      detail: `About ${row.remaining_l.value} L left; threshold ${row.low_fuel_threshold_l.value} L.`,
      link: `/deployments/${row.deployment_id}`,
      notification_id: null,
      section_id: null,
      occurred_at: nowIso,
    });
  }
  attention.sort((a, b) => (a.severity === b.severity ? b.occurred_at.localeCompare(a.occurred_at) : a.severity === "critical" ? -1 : 1));

  return {
    date,
    section_id: sectionId ?? null,
    attention,
    production: {
      target_t: shift?.target_t ?? null,
      supervisor_expected_t: deployments.some((d) => d.supervisor_expected_t != null)
        ? round(deployments.reduce((sum, d) => sum + (d.supervisor_expected_t ?? 0), 0))
        : null,
      expected_t: sumEstimate("expected", part((e) => e.output.expected_t), "t", "No machines planned"),
      camera_estimate_t: sumEstimate("camera_estimate", part((e) => e.output.camera_estimate_t), "t", "No camera estimate yet"),
      // INV-10: null until something is measured, never the estimate.
      measured_t: sumEstimate("measured", part((e) => e.output.measured_t), "t", "Not measured yet"),
      // ADD-25 (CQ-54): each machine's figures side by side.
      by_machine: estimated
        .filter(({ d }) => d.status !== "cancelled")
        .map(({ d, e }) => ({
          deployment_id: d.id,
          equipment_code: d.primary_equipment.code,
          status: d.status,
          supervisor_expected_t: d.supervisor_expected_t ?? null,
          expected_t: e.output.expected_t,
          camera_estimate_t: e.output.camera_estimate_t,
          measured_t: e.output.measured_t,
        })),
    },
    forecast: { hours, output_t: forecastFor(db, estimated, hours, now, new Map(fuelRows.map((r) => [r.deployment_id, r]))) },
    machines: { counts, items: machines },
    cameras: {
      ok: cameras.filter((c) => c.health === "ok").length,
      problem: cameras.filter((c) => c.health !== "ok").length,
      cycles_accepted: todaysObs.filter((o) => o.kind === "scoop_cycle" && o.status === "accepted").length,
      cycles_needing_review: todaysObs.filter((o) => o.status === "needs_review").length,
      simulated: cameras.some((c) => c.simulated),
    },
    fuel: {
      rows: fuelRows,
      requests_waiting: db.fuelRequests.filter((r) => r.state === "requested" && scoped(r.section_id)).length,
    },
    attendance,
    cash,
    requests_open: db.shiftRequests.filter((r) => (r.state === "open" || r.state === "escalated") && scoped(r.section_id)).length,
    problems_open: db.problemReports.filter((p) => p.status === "open" && scoped(p.section_id)).length,
    // ADD-65 (CQ-73): deliveries recorded on site and not yet checked by a Site manager.
    deliveries_awaiting_receipt: db.cashRequests.filter((c) => scoped(c.section_id)).flatMap((c) => c.deliveries ?? []).filter((d) => d.received === null).length,
    open_alerts: db.notifications.filter((n) => !n.acked_at && n.severity !== "info").length,
  };
}
