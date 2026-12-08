// Phase 4 of addons-4.md: ore grading (ADD-43), the daily production and fuel plan (ADD-44, 51, 52),
// the fuel-plan check of fuel requests (ADD-58). Backend: app/modules/planning.
import type { DailyPlan, EstimateValue, FuelPlanCheck, OreGrading, ProductionPlanPeriod } from "@mine360/schemas";
import { harareDate } from "./clock";
import { computeEstimates } from "./estimates";
import { actualTonnesPerLitre } from "./stockpiles";
import type { MockDailyPlan, MockDb, MockOreGrading } from "./types";

const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;

/** The current grading of an area for a date: the latest entered. */
export function gradingOf(db: MockDb, workAreaId: string, date: string): MockOreGrading | undefined {
  return db.oreGradings
    .filter((g) => g.work_area.id === workAreaId && g.date === date)
    .sort((a, b) => b.entered_at.localeCompare(a.entered_at))[0];
}

export function gradingView(db: MockDb, grading: MockOreGrading): OreGrading {
  return { ...grading, current: gradingOf(db, grading.work_area.id, grading.date)?.id === grading.id };
}

const areaName = (db: MockDb, id: string) => db.geofences.find((g) => g.id === id)?.name ?? id;

function estimate(kind: EstimateValue["kind"], value: number | null, unit: string, assumptions: string[]): EstimateValue {
  return { kind, value: value === null ? null : round(value), unit, assumptions, available: value !== null };
}

/**
 * ADD-44: after release, the day's forecast from the deployments' own output forecasts, and the
 * gold from each one's work-area grading. Measured tonnes beside it, never merged (INV-11).
 */
function dayOutput(db: MockDb, date: string, now: Date): DailyPlan["output"] {
  const deployments = db.deployments.filter((d) => d.status !== "cancelled" && harareDate(new Date(d.planned_start_at)) === date);
  if (deployments.length === 0) {
    const none = ["No machine released for this day yet"];
    return { forecast_t: estimate("forecast", null, "t", none), forecast_gold_g: estimate("forecast", null, "g", none), measured_t: estimate("measured", null, "t", none) };
  }
  let forecastT = 0;
  let forecastGold = 0;
  let goldKnown = true;
  let anyForecast = false;
  let measuredT = 0;
  let anyMeasured = false;
  const assumptions: string[] = [];
  const goldAssumptions: string[] = [];
  for (const d of deployments) {
    const { output } = computeEstimates(db, d, now);
    if (output.forecast_t.available && output.forecast_t.value !== null) {
      anyForecast = true;
      forecastT += output.forecast_t.value;
      assumptions.push(`${d.primary_equipment.code}: ${round(output.forecast_t.value)} t forecast`);
      const grading = d.work_area ? gradingOf(db, d.work_area.id, date) : undefined;
      if (grading) {
        forecastGold += output.forecast_t.value * grading.grade_g_per_t;
        goldAssumptions.push(`${d.primary_equipment.code}: ${round(output.forecast_t.value)} t × ${grading.grade_g_per_t} g/t (${grading.work_area.name})`);
      } else {
        goldKnown = false;
        goldAssumptions.push(`${d.primary_equipment.code}: its work area is not graded`);
      }
    }
    if (output.measured_t.available && output.measured_t.value !== null) {
      anyMeasured = true;
      measuredT += output.measured_t.value;
    }
  }
  return {
    forecast_t: estimate("forecast", anyForecast ? forecastT : null, "t", anyForecast ? assumptions : ["No forecast yet: machines not working long enough"]),
    forecast_gold_g: estimate("forecast", anyForecast && goldKnown ? forecastGold : null, "g", goldAssumptions.length > 0 ? goldAssumptions : ["No tonnage forecast yet"]),
    measured_t: estimate("measured", anyMeasured ? measuredT : null, "t", anyMeasured ? ["Sum of the day's measured output"] : ["Not measured yet"]),
  };
}

export function dailyPlanView(db: MockDb, plan: MockDailyPlan, now: Date): DailyPlan {
  const fuelLines = plan.fuel_lines.map((line) => {
    const machine = db.equipment.find((e) => e.id === line.equipment_id);
    return { equipment: { id: line.equipment_id, code: machine?.code ?? line.equipment_id }, category: machine?.category ?? "other", fuel_l: line.fuel_l, oil_l: line.oil_l, grease_kg: line.grease_kg };
  });
  const areaLines = plan.area_lines.map((line) => {
    const grading = gradingOf(db, line.work_area_id, plan.date);
    return {
      work_area: { id: line.work_area_id, name: areaName(db, line.work_area_id) },
      planned_t: line.planned_t,
      grading: grading ? { grade_g_per_t: grading.grade_g_per_t, label: grading.label, sand_pct: grading.sand_pct } : null,
      expected_gold_g: grading ? round(line.planned_t * grading.grade_g_per_t) : null,
    };
  });
  const fuel = round(fuelLines.reduce((s, l) => s + l.fuel_l, 0));
  const tonnes = round(areaLines.reduce((s, l) => s + l.planned_t, 0));
  return {
    date: plan.date,
    note: plan.note,
    set_by_name: plan.set_by_name,
    set_at: plan.set_at,
    fuel_lines: fuelLines,
    area_lines: areaLines,
    totals: {
      fuel_l: fuel,
      oil_l: round(fuelLines.reduce((s, l) => s + l.oil_l, 0)),
      grease_kg: round(fuelLines.reduce((s, l) => s + l.grease_kg, 0)),
      expected_t: tonnes,
      expected_gold_g: areaLines.every((l) => l.expected_gold_g !== null) ? round(areaLines.reduce((s, l) => s + (l.expected_gold_g ?? 0), 0)) : null,
      planned_t_per_l: fuel > 0 ? round(tonnes / fuel) : null,
    },
    baseline_t_per_l: db.settings.operating_rules.baseline_t_per_l ?? null,
    output: dayOutput(db, plan.date, now),
    // ADD-53: what the day actually moved per litre, once it has started.
    actual: plan.date <= harareDate(now) ? actualTonnesPerLitre(db, plan.date) : null,
  };
}

/** A week (or any period) is the sum of its days (ADD-44). */
export function planPeriod(db: MockDb, from: string, to: string, now: Date): ProductionPlanPeriod {
  const days = db.dailyPlans
    .filter((p) => from <= p.date && p.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((p) => dailyPlanView(db, p, now));
  const sum = (pick: (d: DailyPlan) => number) => round(days.reduce((s, d) => s + pick(d), 0));
  const fuel = sum((d) => d.totals.fuel_l);
  const tonnes = sum((d) => d.totals.expected_t);
  return {
    from,
    to,
    baseline_t_per_l: db.settings.operating_rules.baseline_t_per_l ?? null,
    days,
    totals: {
      fuel_l: fuel,
      oil_l: sum((d) => d.totals.oil_l),
      grease_kg: sum((d) => d.totals.grease_kg),
      expected_t: tonnes,
      expected_gold_g: days.every((d) => d.totals.expected_gold_g !== null) ? sum((d) => d.totals.expected_gold_g ?? 0) : null,
      planned_t_per_l: fuel > 0 ? round(tonnes / fuel) : null,
    },
  };
}

/** ADD-58: litres already approved for a machine on a date (fuel requests approved or received). */
function committedLitres(db: MockDb, equipmentId: string, date: string): number {
  return db.fuelRequests
    .filter((f) => f.equipment.id === equipmentId && (f.state === "approved" || f.state === "received") && harareDate(new Date(f.requested_at)) === date)
    .reduce((s, f) => s + f.litres_requested, 0);
}

/** ADD-58: is this request within the machine's planned fuel for the day? No plan line = beyond. */
export function fuelPlanCheck(db: MockDb, equipmentId: string, date: string, litres: number): FuelPlanCheck {
  const line = db.dailyPlans.find((p) => p.date === date)?.fuel_lines.find((l) => l.equipment_id === equipmentId);
  const committed = round(committedLitres(db, equipmentId, date));
  if (!line) return { date, planned_l: null, committed_l: committed, remaining_l: null, within: false, over_l: litres };
  const remaining = round(line.fuel_l - committed);
  const within = litres <= remaining;
  return { date, planned_l: line.fuel_l, committed_l: committed, remaining_l: remaining, within, over_l: within ? null : round(litres - Math.max(remaining, 0)) };
}

/** ADD-58: fuel issued to a machine on a date, for flagging issues beyond the plan. */
export function issuedLitres(db: MockDb, equipmentCode: string, date: string): number {
  return db.fuelMovements
    .filter((m) => m.kind === "issue" && m.equipment_code === equipmentCode && harareDate(new Date(m.occurred_at)) === date)
    .reduce((s, m) => s + Math.abs(m.litres), 0);
}

export function plannedLitres(db: MockDb, equipmentId: string, date: string): number | null {
  return db.dailyPlans.find((p) => p.date === date)?.fuel_lines.find((l) => l.equipment_id === equipmentId)?.fuel_l ?? null;
}
