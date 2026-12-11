// Phase 6 of addons-4.md: the Executive portal's summaries (ADD-54…57). Backend: app/modules/executive.
import { hireIn, kitchenIn, lossesIn, payRunsWaitingFor, payrollIn } from "./executive-extras";
import {
  addMoney,
  CASH_CATEGORIES,
  MATERIAL_STAGES,
  zeroMoney,
  type CashRequest,
  type EstimateValue,
  type ExecutiveSummary,
  type ExecutiveTrend,
  type TrendDay,
  type MachineDay,
  type MachineDayRow,
  type MachinePerson,
  type MaterialRecord,
  type Money,
  type StageTotal,
} from "@mine360/schemas";
import { approvedAmount } from "./budget";
import { addDays, harareDate, harareDayBounds } from "./clock";
import { computeEstimates } from "./estimates";
import { reconciliationRows } from "./handlers/fuel";
import { issuedLitres, planPeriod, plannedLitres } from "./planning";
import { actualTonnesPerLitre } from "./stockpiles";
import type { MockDb } from "./types";

const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;
const USD = zeroMoney("USD");
const sumMoney = (items: Money[]) => items.reduce((s, m) => addMoney(s, m), USD);

/** Cash states in which an approval stands (as budget.ts counts against a line). */
const COUNTED: readonly CashRequest["state"][] = ["approved", "released", "partially_accounted", "accounted", "closed"];

/** ADD-56: the approval is the System's (within the approved budget) or a person's (outside it). */
export function approvedBySystem(request: CashRequest): boolean {
  return [...request.events].reverse().find((e) => e.kind === "approved")?.actor_name === "System";
}

/** USD cash requests made in [from, to) (the report's rule: the request's first event). */
export function cashInPeriod(db: MockDb, from: string, to: string): CashRequest[] {
  const start = harareDayBounds(from).from;
  const end = harareDayBounds(to).from;
  return db.cashRequests.filter((c) => {
    const at = c.events[0]?.occurred_at ?? "";
    return c.amount.currency === "USD" && at >= start && at < end;
  });
}

/** ADD-56: approved within the plan (System) and outside it (Boss). */
export function cashWithinOutside(requests: CashRequest[]): { within_plan: Money; outside_plan: Money } {
  const counted = requests.filter((c) => COUNTED.includes(c.state));
  return {
    within_plan: sumMoney(counted.filter(approvedBySystem).map(approvedAmount)),
    outside_plan: sumMoney(counted.filter((c) => !approvedBySystem(c)).map(approvedAmount)),
  };
}

/** Litres issued from the store per machine code and day, in [from, to). */
function issuesByDay(db: MockDb, from: string, to: string): Map<string, Map<string, number>> {
  const byDay = new Map<string, Map<string, number>>();
  for (const m of db.fuelMovements) {
    if (m.kind !== "issue" || !m.equipment_code) continue;
    const day = harareDate(new Date(m.occurred_at));
    if (day < from || day >= to) continue;
    const machines = byDay.get(day) ?? new Map<string, number>();
    machines.set(m.equipment_code, (machines.get(m.equipment_code) ?? 0) + Math.abs(m.litres));
    byDay.set(day, machines);
  }
  return byDay;
}

/** Litres issued from the store in [from, to) (the ledger, every machine). */
export function issuedFuelLitres(db: MockDb, from: string, to: string): number {
  return round([...issuesByDay(db, from, to).values()].reduce((s, day) => s + [...day.values()].reduce((a, l) => a + l, 0), 0), 1);
}

/**
 * ADD-58: litres issued beyond each machine's plan for the day, in [from, to). Only days with a
 * plan count; on such a day a machine with no plan line is beyond it by all it was issued.
 */
export function beyondPlanLitres(db: MockDb, from: string, to: string): number {
  let over = 0;
  for (const [day, machines] of issuesByDay(db, from, to)) {
    const plan = db.dailyPlans.find((p) => p.date === day);
    if (!plan) continue;
    for (const [code, litres] of machines) {
      const id = db.equipment.find((e) => e.code === code)?.id;
      const planned = plan.fuel_lines.find((l) => l.equipment_id === id)?.fuel_l ?? 0;
      over += Math.max(0, litres - planned);
    }
  }
  return round(over, 1);
}

/** ADD-44: the planned litres of the daily plans in [from, to). */
export function plannedFuelLitres(db: MockDb, from: string, to: string): number {
  return round(db.dailyPlans.filter((p) => from <= p.date && p.date < to).reduce((s, p) => s + p.fuel_lines.reduce((a, l) => a + l.fuel_l, 0), 0), 1);
}

function stageTotals(records: MaterialRecord[]): StageTotal[] {
  return MATERIAL_STAGES.map((stage) => {
    const unit = stage === "gold_recovered" ? "g" : "t";
    const matching = records.filter((m) => m.stage === stage && m.unit === unit);
    return { stage, unit, quantity: matching.length > 0 ? round(matching.reduce((s, m) => s + m.quantity, 0)) : null };
  });
}

const NO_SECTION = "Not assigned to a section";

function estimate(kind: EstimateValue["kind"], value: number | null, unit: string, assumptions: string[]): EstimateValue {
  return { kind, value: value === null ? null : round(value), unit, assumptions, available: value !== null };
}

/** Days of [from, to) up to and including today. */
function daysSoFar(from: string, to: string, today: string): string[] {
  const days: string[] = [];
  for (let d = from; d < to && d <= today; d = addDays(d, 1)) days.push(d);
  return days;
}

export function executiveSummary(db: MockDb, from: string, to: string, now: Date, viewerId?: string): ExecutiveSummary {
  const start = harareDayBounds(from).from;
  const end = harareDayBounds(to).from;
  const inPeriod = (iso: string) => iso >= start && iso < end;
  const today = harareDate(now);

  // Fuel (ADD-54, ADD-58, INV-18).
  const recon = reconciliationRows(db, now).filter((row) => row.date >= from && row.date < to);
  const plan = planPeriod(db, from, addDays(to, -1), now);
  const actual = daysSoFar(from, to, today).map((d) => actualTonnesPerLitre(db, d));
  const withTonnes = actual.filter((a) => a.stockpile_t.value !== null);
  const stockpileT = withTonnes.reduce((s, a) => s + (a.stockpile_t.value ?? 0), 0);
  const stockpileL = withTonnes.reduce((s, a) => s + a.fuel_issued_l, 0);
  const daysCounted = withTonnes.length;

  // Cash (ADD-56, INV-17).
  const usd = cashInPeriod(db, from, to);
  const total = (pick: (c: CashRequest) => Money) => sumMoney(usd.map(pick));
  const waiting = usd.filter((c) => c.state === "requested");
  const plans = db.budgetPlans.filter((p) => p.currency === "USD" && p.starts_on < to && p.ends_on >= from);
  // Cash categories only: salaries are paid by pay runs (additions.md §L), shown under Pay.
  const categories = CASH_CATEGORIES.map((category) => {
    const lines = plans.flatMap((p) => p.lines).filter((l) => l.category === category && l.state === "approved");
    const mine = usd.filter((c) => c.category === category);
    return {
      category,
      budget: lines.length > 0 ? sumMoney(lines.map((l) => l.amount)) : null,
      ...cashWithinOutside(mine),
      waiting: sumMoney(mine.filter((c) => c.state === "requested").map((c) => c.amount)),
    };
  });

  // Output (ADD-54, INV-11, INV-16).
  const records = db.materialRecords.filter((m) => inPeriod(m.occurred_at));
  const sections = [...new Set(records.map((m) => m.from_section ?? m.to_section ?? NO_SECTION))].sort((a, b) =>
    a === NO_SECTION ? 1 : b === NO_SECTION ? -1 : a.localeCompare(b),
  );
  const planAssumptions = plan.days.length === 0 ? ["No production plan for the period"] : [`Sum of ${plan.days.length} daily plan(s)`];

  // Problems by section, attendance.
  const problems = db.problemReports.filter((p) => inPeriod(p.occurred_at));
  const sectionIds = [...new Set(problems.map((p) => p.section_id ?? null))];
  const shiftIds = new Set(db.shifts.filter((s) => s.date >= from && s.date < to).map((s) => s.id));
  const marks = db.attendance.filter((a) => shiftIds.has(a.shift_id));
  const count = (status: string) => marks.filter((m) => m.status === status).length;

  return {
    from,
    to,
    fuel: {
      planned_l: plannedFuelLitres(db, from, to),
      issued_l: issuedFuelLitres(db, from, to),
      field_recorded_l: round(recon.reduce((s, r) => s + r.field_recorded_l, 0), 1),
      estimated_l: round(recon.reduce((s, r) => s + r.estimated_l, 0), 1),
      beyond_plan_l: beyondPlanLitres(db, from, to),
      planned_t_per_l: plan.totals.planned_t_per_l,
      actual_t_per_l: stockpileL > 0 ? round(stockpileT / stockpileL) : null,
      baseline_t_per_l: db.settings.operating_rules.baseline_t_per_l ?? null,
    },
    cash: {
      ...cashWithinOutside(usd),
      waiting: { count: waiting.length, amount: sumMoney(waiting.map((c) => c.amount)) },
      released: total((c) => c.released),
      verified: total((c) => c.verified),
      returned: total((c) => c.returned),
      unexplained: total((c) => c.unexplained),
      categories,
    },
    output: {
      expected_t: estimate("expected", plan.days.length > 0 ? plan.totals.expected_t : null, "t", planAssumptions),
      expected_gold_g: estimate(
        "expected",
        plan.days.length > 0 ? plan.totals.expected_gold_g : null,
        "g",
        plan.days.length === 0 ? planAssumptions : plan.totals.expected_gold_g === null ? ["A planned work area has no ore grading"] : ["Planned tonnes × each area's grade (g/t)"],
      ),
      stockpile_t: estimate(
        "count_estimate",
        daysCounted > 0 ? stockpileT : null,
        "t",
        daysCounted > 0 ? ["The gate guard's trips × that day's average tipper load", `${daysCounted} day(s) with trips counted`] : ["No trips counted in the period"],
      ),
      stages: stageTotals(records),
      by_section: sections.map((section) => ({ section, stages: stageTotals(records.filter((m) => (m.from_section ?? m.to_section ?? NO_SECTION) === section)) })),
    },
    problems: sectionIds
      .map((id) => {
        const mine = problems.filter((p) => (p.section_id ?? null) === id);
        const section = id ? db.sections.find((s) => s.id === id) : undefined;
        return {
          section: id ? { id, name: section?.name ?? id } : null,
          open: mine.filter((p) => p.status === "open").length,
          critical_open: mine.filter((p) => p.status === "open" && p.kind === "safety_stop").length,
          resolved: mine.filter((p) => p.status === "resolved").length,
        };
      })
      .sort((a, b) => (a.section === null ? 1 : b.section === null ? -1 : a.section.name.localeCompare(b.section.name))),
    attendance: { present: count("present"), late: count("late"), absent: count("absent"), leave: count("leave") },
    decisions: {
      budget_lines: db.budgetPlans.flatMap((p) => p.lines).filter((l) => l.state === "pending").length,
      // ADD-83: only requests this executive can act on now; those they approved wait on someone else.
      cash_requests: db.cashRequests.filter((c) => c.state === "requested" && cashActionable(db, c, viewerId)).length,
      cash_waiting_on_others: db.cashRequests.filter((c) => c.state === "requested" && approvedBy(c, viewerId)).length,
      // additions.md §L: a request this executive already approved waits on another executive.
      fuel_requests: db.fuelRequests.filter((f) => f.state === "requested" && f.requested_by_id !== viewerId && !(db.fuelApprovers[f.id] ?? []).includes(viewerId ?? "")).length,
      pay_runs: payRunsWaitingFor(db, viewerId ?? ""),
    },
    // additions.md Phase 10 (CQ-80): ADD-83 steps 4 and 5.
    losses: lossesIn(db, from, to, now),
    hire: hireIn(db, from, to),
    kitchen: kitchenIn(db, from, to),
    payroll: payrollIn(db, from, to, viewerId),
    notes: [
      ...(usd.length < cashInPeriodAll(db, from, to) ? ["Cash totals are in USD; ZWG requests are not converted"] : []),
      "Stockpile tonnes are an estimate from the gate guard's trip counts",
    ],
  };
}

function approvedBy(c: MockDb["cashRequests"][number], viewerId: string | undefined): boolean {
  const version = c.version ?? 1;
  return viewerId !== undefined && (c.approval?.approvals ?? []).some((a) => a.by_id === viewerId && a.version === version);
}

/** Can this executive approve it now: not their own, not already approved by them, not blocked (ADD-60). */
function cashActionable(db: MockDb, c: MockDb["cashRequests"][number], viewerId: string | undefined): boolean {
  if (viewerId === undefined) return true;
  return db.cashRequesters[c.id] !== viewerId && !approvedBy(c, viewerId) && !c.approval?.blocked_reason;
}

function cashInPeriodAll(db: MockDb, from: string, to: string): number {
  const start = harareDayBounds(from).from;
  const end = harareDayBounds(to).from;
  return db.cashRequests.filter((c) => (c.events[0]?.occurred_at ?? "") >= start && (c.events[0]?.occurred_at ?? "") < end).length;
}

/** Work start to finish (or now), with the closed and open pauses left out (ADD-55). */
function hoursWorked(db: MockDb, deploymentId: string, now: Date): number | null {
  const events = db.events.filter((e) => e.deployment_id === deploymentId).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  const started = events.find((e) => e.kind === "work_started")?.occurred_at;
  if (!started) return null;
  const finished = events.find((e) => e.kind === "finished")?.occurred_at ?? now.toISOString();
  const stop = Date.parse(finished);
  const paused = db.pauses
    .filter((p) => p.deployment_id === deploymentId)
    .reduce((s, p) => s + Math.max(0, Math.min(Date.parse(p.ended_at ?? finished), stop) - Math.max(Date.parse(p.started_at), Date.parse(started))), 0);
  return Math.max(0, (stop - Date.parse(started) - paused) / 3_600_000);
}

/** ADD-55: each machine of the register on a day, with who ran it, hours, fuel and output. */
export function machineDay(db: MockDb, date: string, now: Date): MachineDay {
  const deployments = db.deployments.filter((d) => d.status !== "cancelled" && harareDate(new Date(d.planned_start_at)) === date);
  const shiftIds = new Set(db.shifts.filter((s) => s.date === date).map((s) => s.id));
  const crew = db.crewAssignments.filter((c) => shiftIds.has(c.shift_id) && c.equipment);
  const name = (id: string) => db.people.find((p) => p.id === id)?.name ?? id;

  const rows: MachineDayRow[] = [...db.equipment]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((machine) => {
      const primary = deployments.filter((d) => d.primary_equipment.id === machine.id);
      const supporting = deployments.some((d) => d.support_equipment.some((s) => s.id === machine.id));
      const people: MachinePerson[] = [];
      const add = (person: MachinePerson) => {
        if (!people.some((p) => p.id === person.id)) people.push(person);
      };
      for (const d of primary) add({ id: d.operator.id, name: d.operator.name, source: "release" });
      for (const c of crew.filter((x) => x.equipment?.id === machine.id)) add({ id: c.employee_id, name: name(c.employee_id), source: "crew_list" });

      const fuel = issuedLitres(db, machine.code, date);
      let hours: number | null = null;
      let expected: number | null = null;
      let measured: number | null = null;
      let reason: string | null = null;
      for (const d of primary) {
        const h = hoursWorked(db, d.id, now);
        if (h !== null) hours = (hours ?? 0) + h;
        const { output } = computeEstimates(db, d, now);
        if (output.expected_t.value !== null) expected = (expected ?? 0) + output.expected_t.value;
        const m = db.measurements[d.id];
        if (m?.status === "measured" && m.quantity !== undefined && m.quantity !== null && m.unit === "t") measured = (measured ?? 0) + m.quantity;
        else if (m && m.status !== "measured") reason = m.reason_if_missing ?? null;
      }
      const fed = machine.category === "wash_plant" ? db.washPlantRuns.filter((r) => r.date === date && r.tonnes_fed !== null) : [];
      const section = db.sections.find((s) => s.id === machine.section_id);
      return {
        equipment: { id: machine.id, code: machine.code, category: machine.category },
        section: section ? { id: section.id, name: section.name } : null,
        used: primary.length > 0 || supporting || fuel > 0 || fed.length > 0,
        people,
        deployments: primary.length,
        hours_worked: hours === null ? null : round(hours, 1),
        fuel_issued_l: round(fuel, 1),
        fuel_planned_l: plannedLitres(db, machine.id, date),
        expected_t: expected === null ? null : round(expected),
        measured_t: measured === null ? null : round(measured),
        not_measured_reason: measured === null ? reason : null,
        plant_fed_t: fed.length > 0 ? round(fed.reduce((s, r) => s + (r.tonnes_fed ?? 0), 0)) : null,
      };
    });
  return { date, rows };
}

/** ADD-54: each day of [from, to): planned and issued fuel, and the measured output stages. */
export function executiveTrend(db: MockDb, from: string, to: string): ExecutiveTrend {
  const days: TrendDay[] = [];
  for (let date = from; date < to; date = addDays(date, 1)) {
    const plan = db.dailyPlans.find((p) => p.date === date);
    const records = db.materialRecords.filter((m) => harareDate(new Date(m.occurred_at)) === date);
    const stage = (name: MaterialRecord["stage"], unit: MaterialRecord["unit"]) => {
      const matching = records.filter((m) => m.stage === name && m.unit === unit);
      return matching.length > 0 ? round(matching.reduce((s, m) => s + m.quantity, 0)) : null;
    };
    days.push({
      date,
      fuel_planned_l: plan ? round(plan.fuel_lines.reduce((s, l) => s + l.fuel_l, 0), 1) : null,
      fuel_issued_l: issuedFuelLitres(db, date, addDays(date, 1)),
      stockpiled_t: stage("stockpiled", "t"),
      processed_t: stage("processed", "t"),
      gold_g: stage("gold_recovered", "g"),
    });
  }
  return { from, to, days };
}
