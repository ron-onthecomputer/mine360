// Phase 6 of addons-4.md: the Executive portal for the Boss (ADD-54…59). Backend: app/modules/executive.
import { z } from "zod";
import { BudgetCategory } from "./budget";
import { Id, IsoDate, Money } from "./common";
import { EstimateValue } from "./deployments";
import { MaterialStage, MaterialUnit } from "./production";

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
  decisions: z.object({ budget_lines: z.number().int().nonnegative(), cash_requests: z.number().int().nonnegative(), fuel_requests: z.number().int().nonnegative() }),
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
