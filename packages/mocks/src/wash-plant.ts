// additions.md Phase 4: wash plant shift targets with the limiting factor (ADD-69) and the clean
// production record (ADD-70). Backend: app/modules/washplant (CQ-74).
import type {
  CleanProductionDifference,
  CleanProductionRecord,
  CleanWeighing,
  EstimateValue,
  ObservedFigure,
  PileRef,
  Shift,
  WashPlantDay,
  WashPlantLimit,
  WashPlantLimitFactor,
  WashPlantLimits,
  WashPlantSettings,
  WashPlantTarget,
} from "@mine360/schemas";
import { addDays, harareDate, hoursBetween } from "./clock";
import { carryCapacity } from "./stockpiles";
import type { MockDb } from "./types";

/** Our defaults (additions.md §F), stored as the starting settings; the Site manager confirms them. */
export const WASH_PLANT_DEFAULTS = { throughput_tph: 50, recovery_pct: 85 } as const;
/** Observed figures use the last 14 days of runs. */
export const OBSERVED_WINDOW_DAYS = 14;
/** ADD-70: recovered gold this far from the expected needs an explanation (our setting, §F). */
export const RECOVERY_DIFFERENCE_PCT = 15;
/** ADD-70: cleaned gold this much below the recovered gold needs an explanation (our setting, §F). */
export const CLEANING_LOSS_PCT = 5;

export interface MockWashPlantTarget extends Omit<WashPlantTarget, "expected_gold_g"> {
  date: string;
}

export interface MockCleanWeighing extends CleanWeighing {
  weighed_by_id: string;
}

export interface MockCleanProduction
  extends Omit<CleanProductionRecord, "status" | "runs" | "expected_gold_g" | "differences" | "weighings"> {
  run_ids: string[];
  weighings: MockCleanWeighing[];
}

const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;
const fmt = (n: number) => String(round(n));

function estimate(kind: EstimateValue["kind"], value: number | null, unit: string, assumptions: string[]): EstimateValue {
  return { kind, value: value === null ? null : round(value), unit, assumptions, available: value !== null };
}

export function pileRef(db: MockDb, pileId: string): PileRef {
  const pile = db.stockpiles.find((p) => p.id === pileId);
  return { id: pileId, name: pile?.name ?? pileId, grade: pile?.grade ?? "low" };
}

/**
 * The grade (g/t) of ore with a label, from the ore gradings within 14 days of the date: the latest
 * on or before it, else the earliest after it. Null when none.
 */
export function gradeFor(db: MockDb, label: PileRef["grade"], date: string): { value: number | null; basis: string } {
  const near = db.oreGradings.filter((g) => g.label === label && g.date >= addDays(date, -OBSERVED_WINDOW_DAYS) && g.date <= addDays(date, OBSERVED_WINDOW_DAYS));
  const before = near.filter((g) => g.date <= date).sort((a, b) => b.date.localeCompare(a.date) || b.entered_at.localeCompare(a.entered_at))[0];
  const after = near.filter((g) => g.date > date).sort((a, b) => a.date.localeCompare(b.date))[0];
  const g = before ?? after;
  if (!g) return { value: null, basis: `No ${label} grade ore grading within ${OBSERVED_WINDOW_DAYS} days: grade not known` };
  return { value: g.grade_g_per_t, basis: `${g.grade_g_per_t} g/t from the ${label} grade grading of ${g.work_area.name} on ${g.date}` };
}

function windowRuns(db: MockDb, date: string) {
  return db.washPlantRuns.filter((r) => r.date <= date && r.date > addDays(date, -OBSERVED_WINDOW_DAYS));
}

/** ADD-69: median of tonnes fed ÷ hours run over the last 14 days of runs. */
export function observedThroughput(db: MockDb, date: string): ObservedFigure {
  const rates = windowRuns(db, date)
    .filter((r) => r.tonnes_fed !== null && r.hours_run !== null && r.hours_run > 0)
    .map((r) => (r.tonnes_fed ?? 0) / (r.hours_run ?? 1))
    .sort((a, b) => a - b);
  if (rates.length === 0) return { value: null, runs: 0, assumptions: [`No run with tonnes fed and hours run in the last ${OBSERVED_WINDOW_DAYS} days`] };
  const mid = Math.floor(rates.length / 2);
  const median = rates.length % 2 === 1 ? (rates[mid] ?? 0) : ((rates[mid - 1] ?? 0) + (rates[mid] ?? 0)) / 2;
  return { value: round(median, 1), runs: rates.length, assumptions: [`Median of tonnes fed ÷ hours run over ${rates.length} runs in the last ${OBSERVED_WINDOW_DAYS} days`] };
}

/** ADD-69: gold recovered ÷ (tonnes fed × the pile's grade), over the last 14 days of runs. */
export function observedRecovery(db: MockDb, date: string): ObservedFigure {
  let gold = 0;
  let inOre = 0;
  let runs = 0;
  const bases = new Set<string>();
  for (const r of windowRuns(db, date)) {
    if (r.tonnes_fed === null || r.gold_g === null) continue;
    const grade = gradeFor(db, r.source_pile.grade, r.date);
    if (grade.value === null || grade.value === 0) continue;
    gold += r.gold_g;
    inOre += r.tonnes_fed * grade.value;
    runs += 1;
    bases.add(grade.basis);
  }
  if (runs === 0 || inOre === 0) return { value: null, runs: 0, assumptions: ["No run with tonnes fed, gold recovered and a known grade"] };
  return {
    value: round((gold / inOre) * 100, 1),
    runs,
    assumptions: [`${fmt(gold)} g recovered from ${fmt(inOre)} g in the ore fed over ${runs} runs`, "Tonnes fed are taken as processed", ...bases],
  };
}

/** Days with trips into a pile, up to a date. */
function tripDays(db: MockDb, pileId: string, date: string): Map<string, number> {
  const undone = new Set(db.tripCounts.filter((t) => t.kind === "undo" && t.reverses_id).map((t) => t.reverses_id as string));
  const days = new Map<string, number>();
  for (const t of db.tripCounts) {
    if (t.kind !== "trip" || t.pile_id !== pileId || undone.has(t.id)) continue;
    const day = harareDate(new Date(t.tapped_at));
    if (day <= date) days.set(day, (days.get(day) ?? 0) + 1);
  }
  return days;
}

/** ADD-69: ore counted into the pile (trips × that day's carry capacity) less what was fed from it. */
export function stockpileAvailable(db: MockDb, pileId: string, date: string): EstimateValue {
  let counted = 0;
  const assumptions: string[] = [];
  let unknownDays = 0;
  for (const [day, trips] of [...tripDays(db, pileId, date)].sort()) {
    const cap = carryCapacity(db, day).avg_t;
    if (cap === null) unknownDays += 1;
    else counted += trips * cap;
  }
  const fed = db.materialRecords.filter((m) => m.stage === "plant_fed" && m.pile?.id === pileId && m.reporting_period <= date).reduce((s, m) => s + m.quantity, 0);
  assumptions.push(`${fmt(counted)} t counted in (trips × the day's tipper load) less ${fmt(fed)} t fed`);
  if (unknownDays > 0) assumptions.push(`${unknownDays} day(s) of trips without a known tipper load are left out`);
  const left = counted - fed;
  if (left < 0) assumptions.push("More was fed than counted in: the count is incomplete; survey the pile");
  return estimate("count_estimate", Math.max(0, left), "t", assumptions);
}

export function settingsView(db: MockDb): WashPlantSettings {
  return db.washPlantSettings;
}

function shiftHours(shift: Shift) {
  return round(hoursBetween(shift.starts_at, shift.ends_at));
}

export function limitsFor(db: MockDb, shift: Shift, pileId: string | null): WashPlantLimits {
  const s = db.washPlantSettings;
  const pile = pileId ? pileRef(db, pileId) : null;
  const shiftH = shiftHours(shift);
  const operating = Math.max(0, round(shiftH - (s.planned_stoppage_h ?? 0)));
  const hoursBasis = s.planned_stoppage_h === null ? `${fmt(operating)} h (breaks and stoppages not configured: the full shift)` : `${fmt(operating)} h after ${fmt(s.planned_stoppage_h)} h of breaks and stoppages`;
  const available = pile ? stockpileAvailable(db, pile.id, shift.date) : estimate("count_estimate", null, "t", ["Choose the pile to see what it holds"]);
  const limits: WashPlantLimit[] = [
    { factor: "stockpile", max_t: available.value, configured: pile !== null, basis: pile ? `Suitable ore in ${pile.name} (estimate)` : "Choose the pile" },
    {
      factor: "throughput",
      max_t: s.throughput_tph === null ? null : round(s.throughput_tph * operating),
      configured: s.throughput_tph !== null,
      basis: s.throughput_tph === null ? "Plant throughput not configured" : `${fmt(s.throughput_tph)} t/h × ${hoursBasis}`,
    },
    {
      factor: "loading_capacity",
      max_t: s.loading_capacity_tph === null ? null : round(s.loading_capacity_tph * operating),
      configured: s.loading_capacity_tph !== null,
      basis: s.loading_capacity_tph === null ? "Loading and feeding capacity not configured" : `${fmt(s.loading_capacity_tph)} t/h × ${hoursBasis}`,
    },
  ];
  const known = limits.filter((l) => l.max_t !== null);
  const binding = known.sort((a, b) => (a.max_t ?? 0) - (b.max_t ?? 0))[0] ?? null;
  const grade = pile ? gradeFor(db, pile.grade, shift.date) : { value: null, basis: "Choose the pile" };
  return {
    shift_id: shift.id,
    date: shift.date,
    pile,
    stockpile_available_t: available,
    shift_h: shiftH,
    planned_stoppage_h: s.planned_stoppage_h,
    operating_h: operating,
    throughput_tph: s.throughput_tph,
    observed_tph: observedThroughput(db, shift.date),
    loading_capacity_tph: s.loading_capacity_tph,
    recovery_pct: s.recovery_pct,
    observed_recovery_pct: observedRecovery(db, shift.date),
    pile_grade_g_per_t: grade.value,
    grade_basis: grade.basis,
    limits: limits.map((l) => ({ ...l })),
    limiting_factor: (binding?.factor ?? null) as WashPlantLimitFactor | null,
    max_processable_t: binding?.max_t ?? null,
  };
}

/** processed tonnes × the pile's grade × the recovery assumption (ADD-69): an estimate, never measured gold. */
export function expectedGold(db: MockDb, items: { tonnes: number; label: PileRef["grade"]; date: string }[]): EstimateValue {
  const recovery = db.washPlantSettings.recovery_pct;
  if (items.length === 0) return estimate("expected", null, "g", ["Nothing planned"]);
  if (recovery === null) return estimate("expected", null, "g", ["Recovery assumption not configured"]);
  let total = 0;
  const assumptions: string[] = [];
  for (const item of items) {
    const grade = gradeFor(db, item.label, item.date);
    if (grade.value === null) return estimate("expected", null, "g", [grade.basis]);
    total += item.tonnes * grade.value * (recovery / 100);
    assumptions.push(`${fmt(item.tonnes)} t × ${grade.value} g/t × ${recovery} % recovery (assumption)`, grade.basis);
  }
  return estimate("expected", total, "g", [...new Set(assumptions)]);
}

export function targetView(db: MockDb, target: MockWashPlantTarget): WashPlantTarget {
  const { date, ...rest } = target;
  return { ...rest, expected_gold_g: expectedGold(db, [{ tonnes: target.planned_processed_t, label: target.pile.grade, date }]) };
}

function measured(records: number[], unit: string, what: string): EstimateValue {
  return records.length === 0 ? estimate("measured", null, unit, [`No ${what} recorded`]) : estimate("measured", records.reduce((s, n) => s + n, 0), unit, [`${what} records`]);
}

export function washPlantDay(db: MockDb, date: string): WashPlantDay {
  const shifts = db.shifts.filter((s) => s.date === date).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const rows = shifts.map((shift) => {
    const target = db.washPlantTargets.find((t) => t.shift_id === shift.id);
    return { shift: { id: shift.id, kind: shift.kind, starts_at: shift.starts_at, ends_at: shift.ends_at }, target: target ? targetView(db, target) : null };
  });
  const targets = db.washPlantTargets.filter((t) => shifts.some((s) => s.id === t.shift_id));
  const runs = db.washPlantRuns.filter((r) => r.date === date);
  const records = (stage: string) => db.materialRecords.filter((m) => m.stage === stage && m.reporting_period === date).map((m) => m.quantity);
  return {
    date,
    shifts: rows,
    target_feed_t: targets.length === 0 ? null : round(targets.reduce((s, t) => s + t.planned_feed_t, 0)),
    target_processed_t: targets.length === 0 ? null : round(targets.reduce((s, t) => s + t.planned_processed_t, 0)),
    actual_fed_t: measured(runs.flatMap((r) => (r.tonnes_fed === null ? [] : [r.tonnes_fed])), "t", "Wash plant run (tonnes fed)"),
    actual_processed_t: measured(records("processed"), "t", "Processed stage"),
    expected_gold_g: expectedGold(db, targets.map((t) => ({ tonnes: t.planned_processed_t, label: t.pile.grade, date }))),
    measured_gold_g: measured(records("gold_recovered"), "g", "Gold recovered stage"),
  };
}

/* ------------------------------------ clean production ----------------------------------- */

export function latestWeighing(record: MockCleanProduction, kind: CleanWeighing["kind"]): MockCleanWeighing | undefined {
  return record.weighings.filter((w) => w.kind === kind).sort((a, b) => b.weighed_at.localeCompare(a.weighed_at))[0];
}

function runsOf(db: MockDb, record: MockCleanProduction) {
  return record.run_ids.flatMap((id) => {
    const run = db.washPlantRuns.find((r) => r.id === id);
    return run ? [run] : [];
  });
}

export function cleanDifferences(expected: EstimateValue, record: MockCleanProduction): CleanProductionDifference[] {
  const out: CleanProductionDifference[] = [];
  const recovered = latestWeighing(record, "gold_recovered");
  const cleaned = latestWeighing(record, "cleaned_gold");
  if (recovered && expected.value !== null && expected.value > 0) {
    const off = ((recovered.quantity - expected.value) / expected.value) * 100;
    if (Math.abs(off) > RECOVERY_DIFFERENCE_PCT) {
      out.push({ kind: "recovered_vs_expected", message: `Recovered ${fmt(recovered.quantity)} g is ${fmt(Math.abs(off))} % ${off < 0 ? "below" : "above"} the expected ${fmt(expected.value)} g (more than ${RECOVERY_DIFFERENCE_PCT} %)` });
    }
  }
  if (recovered && cleaned && recovered.quantity > 0) {
    const loss = ((recovered.quantity - cleaned.quantity) / recovered.quantity) * 100;
    if (loss > CLEANING_LOSS_PCT) out.push({ kind: "cleaned_vs_recovered", message: `Cleaned ${fmt(cleaned.quantity)} g is ${fmt(loss)} % less than the ${fmt(recovered.quantity)} g recovered (more than ${CLEANING_LOSS_PCT} %)` });
    if (cleaned.quantity > recovered.quantity) out.push({ kind: "cleaned_vs_recovered", message: `Cleaned ${fmt(cleaned.quantity)} g is more than the ${fmt(recovered.quantity)} g recovered` });
  }
  return out;
}

export function cleanStatus(record: MockCleanProduction): CleanProductionRecord["status"] {
  if (record.handover) return "handed_over";
  if (record.finished_at) return "finished";
  if (record.started_at) return "in_progress";
  return "planned";
}

export function cleanView(db: MockDb, record: MockCleanProduction): CleanProductionRecord {
  const runs = runsOf(db, record);
  const expected = expectedGold(
    db,
    runs.flatMap((r) => (r.tonnes_fed === null ? [] : [{ tonnes: r.tonnes_fed, label: r.source_pile.grade, date: r.date }])),
  );
  const { run_ids: _runs, weighings, ...rest } = record;
  return {
    ...rest,
    status: cleanStatus(record),
    runs: runs.map((r) => ({ id: r.id, date: r.date, pile: r.source_pile, tonnes_fed: r.tonnes_fed, gold_g: r.gold_g })),
    expected_gold_g: { ...expected, assumptions: [...expected.assumptions, "Tonnes fed are taken as processed"] },
    weighings: weighings.map(({ weighed_by_id: _by, ...w }) => w),
    differences: cleanDifferences(expected, record),
  };
}
