// Phase 6 of addons-4.md: the Executive portal for the Boss (ADD-54…59). Backend: app/modules/executive.
import { z } from "zod";
import { BudgetCategory } from "./budget";
import { Id, IsoDate, IsoDateTime, Money } from "./common";
import { EstimateValue } from "./deployments";
import { ProblemKind } from "./field-reports";
import { MaterialStage, MaterialUnit } from "./production";

/**
 * CONTRACT-PROPOSAL (CQ-86): additions.md §L what a resolved stoppage cost, two estimates kept apart:
 * the chargeable idle hire cost (per the hire agreement) and tonnes lost (never in dollars).
 */
export const DowntimeEstimate = z.object({
  hours: z.number().nonnegative(),
  hire_cost: Money.nullable(),
  hire_basis: z.array(z.string()),
  tonnes_lost: z.number().nonnegative().nullable(),
  tonnes_basis: z.array(z.string()),
});
export type DowntimeEstimate = z.infer<typeof DowntimeEstimate>;

/** ADD-77, ADD-83: one breakdown, delay or stoppage with what was recorded about it (never guessed). */
export const LossItem = z.object({
  id: Id,
  kind: ProblemKind,
  description: z.string(),
  equipment_code: z.string().nullable(),
  section_name: z.string().nullable(),
  status: z.enum(["open", "resolved"]),
  cause: z.string().nullable(),
  owner_name: z.string().nullable(),
  corrective_action: z.string().nullable(),
  expected_resolution_at: IsoDateTime.nullable(),
  duration_min: z.number().int().nonnegative().nullable(),
  downtime: DowntimeEstimate.nullable(),
});
export type LossItem = z.infer<typeof LossItem>;

// CONTRACT-PROPOSAL (CQ-80): additions.md Phase 10, the Executive summary's remaining sections (ADD-83).
export const ExecutiveLosses = z.object({
  /** Minutes from report to resolution of the problems resolved in the period. */
  downtime_min: z.number().int().nonnegative(),
  open: z.number().int().nonnegative(),
  /** Open problems nobody owns yet (no cause and owner recorded). */
  open_without_owner: z.number().int().nonnegative(),
  /** Up to 10, open first, newest first. */
  items: z.array(LossItem),
  // CONTRACT-PROPOSAL (CQ-86): over the period's resolved stoppages, apart: USD hire cost and tonnes.
  hire_cost_while_down: Money,
  tonnes_lost: z.number().nonnegative().nullable(),
});
export type ExecutiveLosses = z.infer<typeof ExecutiveLosses>;

/** ADD-78, ADD-83: hired machines in USD: productive vs chargeable time, hire cost apart from fuel. */
export const ExecutiveHire = z.object({
  agreements: z.number().int().nonnegative(),
  productive_h: z.number().nonnegative(),
  chargeable_h: z.number().nonnegative(),
  chargeable_days: z.number().nonnegative(),
  /** Verified days in the period only. */
  cost_incurred: Money,
  invoiced: Money,
  paid: Money,
  /** Invoiced − paid to date, not only the period. */
  balance: Money,
  unverified_days: z.number().int().nonnegative(),
  /** Agreements in another currency, left out of the USD figures. */
  other_currency: z.number().int().nonnegative(),
});
export type ExecutiveHire = z.infer<typeof ExecutiveHire>;

/** ADD-71, ADD-83: the kitchen in the period: headcount served, cost of priced items, shortages, unusual waste. */
export const ExecutiveKitchen = z.object({
  meals_planned: z.number().int().nonnegative(),
  meals_served: z.number().int().nonnegative(),
  portions_planned: z.number().int().nonnegative(),
  served: z.number().int().nonnegative(),
  /** USD estimate of the priced ingredients; null when nothing is priced. */
  estimated_cost: Money.nullable(),
  unpriced_items: z.array(z.string()),
  meals_short: z.number().int().nonnegative(),
  unusual_waste_meals: z.number().int().nonnegative(),
});
export type ExecutiveKitchen = z.infer<typeof ExecutiveKitchen>;

/** ADD-74, ADD-83: pay runs ending in the period (USD) and those waiting for approval now. */
export const ExecutivePayroll = z.object({
  runs_waiting: z.number().int().nonnegative(),
  due: Money,
  paid: Money,
  outstanding: Money,
  employees_without_terms: z.number().int().nonnegative(),
});
export type ExecutivePayroll = z.infer<typeof ExecutivePayroll>;

/** One stage's total; null when nothing was recorded (missing stays missing, INV-10, INV-16). */
export const StageTotal = z.object({ stage: MaterialStage, quantity: z.number().nonnegative().nullable(), unit: MaterialUnit });
export type StageTotal = z.infer<typeof StageTotal>;

/** ADD-56: one budget category in the period, approvals within and outside the plan apart. */
export const ExecutiveCashCategory = z.object({
  category: BudgetCategory,
  /** Approved budget lines of the plans that overlap the period; null when none was approved. */
  budget: Money.nullable(),
  /** Approved by the System because it fitted the approved budget line (ADD-39). */
  within_plan: Money,
  /** Approved by a person (the Boss) outside the plan. */
  outside_plan: Money,
  /** Still waiting for the Boss. */
  waiting: Money,
});
export type ExecutiveCashCategory = z.infer<typeof ExecutiveCashCategory>;

// CONTRACT-PROPOSAL (CQ-70): GET /executive/summary?from=&to= (executive.view), period [from, to).
export const ExecutiveSummary = z.object({
  from: IsoDate,
  to: IsoDate,
  /** ADD-54, ADD-58: planned, issued, field-recorded and estimated litres stay separate (INV-18). */
  fuel: z.object({
    planned_l: z.number().nonnegative(),
    issued_l: z.number().nonnegative(),
    field_recorded_l: z.number().nonnegative(),
    estimated_l: z.number().nonnegative(),
    /** Litres of issues that took a machine past its plan for the day. */
    beyond_plan_l: z.number().nonnegative(),
    planned_t_per_l: z.number().nullable(),
    /** ADD-53: stockpile tonnes (the guard's trips, an estimate) ÷ litres issued, over the period. */
    actual_t_per_l: z.number().nullable(),
    baseline_t_per_l: z.number().nullable(),
  }),
  /** ADD-56, INV-17: USD only; each state its own figure, the unexplained balance always present. */
  cash: z.object({
    within_plan: Money,
    outside_plan: Money,
    waiting: z.object({ count: z.number().int().nonnegative(), amount: Money }),
    released: Money,
    verified: Money,
    returned: Money,
    unexplained: Money,
    categories: z.array(ExecutiveCashCategory),
  }),
  /** ADD-54, INV-11, INV-16: planned, estimated and measured apart; every stage separately. */
  output: z.object({
    expected_t: EstimateValue,
    expected_gold_g: EstimateValue,
    stockpile_t: EstimateValue,
    stages: z.array(StageTotal),
    /** Per section as the records name it ("North pit", "Wash plant"…), each stage separately. */
    by_section: z.array(z.object({ section: z.string(), stages: z.array(StageTotal) })),
  }),
  problems: z.array(
    z.object({
      section: z.object({ id: Id, name: z.string() }).nullable(),
      open: z.number().int().nonnegative(),
      critical_open: z.number().int().nonnegative(),
      resolved: z.number().int().nonnegative(),
    }),
  ),
  attendance: z.object({ present: z.number().int(), late: z.number().int(), absent: z.number().int(), leave: z.number().int() }),
  /** ADD-59: what waits for the Boss now (not limited to the period). */
  decisions: z.object({
    budget_lines: z.number().int().nonnegative(),
    /** ADD-83: only requests this executive can act on now (not their own, not already approved by them, not blocked). */
    cash_requests: z.number().int().nonnegative(),
    fuel_requests: z.number().int().nonnegative(),
    // CONTRACT-PROPOSAL (CQ-72): requests this executive approved that wait for a second executive.
    cash_waiting_on_others: z.number().int().nonnegative().nullish(),
    // CONTRACT-PROPOSAL (CQ-80): pay runs this executive can approve now (not their own preparation).
    pay_runs: z.number().int().nonnegative().nullish(),
  }),
  // CONTRACT-PROPOSAL (CQ-80): ADD-83 steps 4 and 5.
  losses: ExecutiveLosses,
  hire: ExecutiveHire,
  kitchen: ExecutiveKitchen,
  payroll: ExecutivePayroll,
  notes: z.array(z.string()),
});
export type ExecutiveSummary = z.infer<typeof ExecutiveSummary>;

export const ExecutivePeriodParams = z.object({ from: IsoDate, to: IsoDate });
export type ExecutivePeriodParams = z.infer<typeof ExecutivePeriodParams>;

/** ADD-55: who ran a machine: the operator from the release, or a driver from the crew list (ADD-24). */
export const MachinePerson = z.object({ id: Id, name: z.string(), source: z.enum(["release", "crew_list"]) });
export type MachinePerson = z.infer<typeof MachinePerson>;

// CONTRACT-PROPOSAL (CQ-70): GET /executive/machines?date= (executive.view).
export const MachineDayRow = z.object({
  equipment: z.object({ id: Id, code: z.string(), category: z.string() }),
  section: z.object({ id: Id, name: z.string() }).nullable(),
  /** Released, supporting a release, or given fuel that day. */
  used: z.boolean(),
  people: z.array(MachinePerson),
  deployments: z.number().int().nonnegative(),
  /** Work start to finish (or now while working), pauses left out; null when work never started. */
  hours_worked: z.number().nonnegative().nullable(),
  fuel_issued_l: z.number().nonnegative(),
  fuel_planned_l: z.number().nonnegative().nullable(),
  /** INV-11: expected and measured apart; a missing measurement keeps its reason (INV-10). */
  expected_t: z.number().nonnegative().nullable(),
  measured_t: z.number().nonnegative().nullable(),
  not_measured_reason: z.string().nullable(),
  /** ADD-47: tonnes fed to the wash plant that day (wash plant only). */
  plant_fed_t: z.number().nonnegative().nullable(),
});
export type MachineDayRow = z.infer<typeof MachineDayRow>;

export const MachineDay = z.object({ date: IsoDate, rows: z.array(MachineDayRow) });
export type MachineDay = z.infer<typeof MachineDay>;

export const MachineDayParams = z.object({ date: IsoDate });
export type MachineDayParams = z.infer<typeof MachineDayParams>;

/** ADD-54: one day of the Boss's trends. Plan and actual apart (INV-11); a stage nobody recorded is null (INV-10). */
export const TrendDay = z.object({
  date: IsoDate,
  /** The day's fuel plan; null when the day has no plan. */
  fuel_planned_l: z.number().nonnegative().nullable(),
  fuel_issued_l: z.number().nonnegative(),
  stockpiled_t: z.number().nonnegative().nullable(),
  processed_t: z.number().nonnegative().nullable(),
  gold_g: z.number().nonnegative().nullable(),
});
export type TrendDay = z.infer<typeof TrendDay>;

// CONTRACT-PROPOSAL (CQ-70): GET /executive/trend?from=&to= (executive.view), [from, to), at most 92 days.
export const ExecutiveTrend = z.object({ from: IsoDate, to: IsoDate, days: z.array(TrendDay) });
export type ExecutiveTrend = z.infer<typeof ExecutiveTrend>;
