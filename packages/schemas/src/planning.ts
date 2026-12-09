import { z } from "zod";
import { Id, IsoDate, IsoDateTime, PageParams } from "./common";
import { EstimateValue } from "./deployments";

/* ------------------------------------------------------------------------------------------ */
/* Production plan (addons-4.md Phase 4): ore grading (ADD-43), the daily production and fuel  */
/* plan (ADD-44, ADD-51, ADD-52) and the excavator task plan (ADD-48).                          */
/* ------------------------------------------------------------------------------------------ */

const Ref = z.object({ id: Id, name: z.string() });

export const ORE_GRADE_LABELS = ["high", "low"] as const;
export const OreGradeLabel = z.enum(ORE_GRADE_LABELS);
export type OreGradeLabel = z.infer<typeof OreGradeLabel>;

/**
 * What the geologist said about a work area for a date, entered by the Site manager. Rock % is
 * 100 − sand %. A later grading of the same area and date replaces it for planning; the earlier one
 * stays in the history (`current` false). Expected gold = tonnes × grade (E2); sand % is information.
 */
// CONTRACT-PROPOSAL (CQ-68)
export const OreGrading = z.object({
  id: Id,
  date: IsoDate,
  work_area: Ref,
  sand_pct: z.number().min(0).max(100),
  rock_pct: z.number().min(0).max(100),
  grade_g_per_t: z.number().nonnegative(),
  label: OreGradeLabel,
  geologist_name: z.string(),
  note: z.string().nullish(),
  entered_by_name: z.string(),
  entered_at: IsoDateTime,
  current: z.boolean(),
});
export type OreGrading = z.infer<typeof OreGrading>;

/** POST /ore-gradings (shift.plan). */
// CONTRACT-PROPOSAL (CQ-68)
export const CreateOreGradingRequest = z.object({
  date: IsoDate,
  work_area_id: Id,
  sand_pct: z.number().min(0).max(100),
  grade_g_per_t: z.number().nonnegative(),
  label: OreGradeLabel,
  geologist_name: z.string().trim().min(1),
  note: z.string().optional(),
});
export type CreateOreGradingRequest = z.infer<typeof CreateOreGradingRequest>;

/** GET /ore-gradings?from=&to= (dates, inclusive). */
export const OreGradingListParams = PageParams.extend({ from: IsoDate.optional(), to: IsoDate.optional() });
export type OreGradingListParams = z.infer<typeof OreGradingListParams>;

/** One machine's fuel, oil and grease for the day (ADD-51): any machine, wash plant and generator too. */
export const FuelPlanLine = z.object({
  equipment: z.object({ id: Id, code: z.string() }),
  category: z.string(),
  fuel_l: z.number().nonnegative(),
  oil_l: z.number().nonnegative(),
  grease_kg: z.number().nonnegative(),
});
export type FuelPlanLine = z.infer<typeof FuelPlanLine>;

/** The tonnes planned from one work area, with its current grading (null = not graded yet). */
export const AreaPlanLine = z.object({
  work_area: Ref,
  planned_t: z.number().positive(),
  grading: z.object({ grade_g_per_t: z.number().nonnegative(), label: OreGradeLabel, sand_pct: z.number() }).nullable(),
  /** planned t × grade; null until the area is graded. */
  expected_gold_g: z.number().nonnegative().nullable(),
});
export type AreaPlanLine = z.infer<typeof AreaPlanLine>;

/**
 * ADD-53: the day's actual base tonnes per litre = stockpile tonnes (the trip-count estimate) ÷
 * fuel issued that day. Flagged below the site baseline by more than 10 %, with the machines that
 * used the most fuel. An estimate while it rests on trip counts (INV-11).
 */
// CONTRACT-PROPOSAL (CQ-69): see CONTRACT_QUESTIONS.md
export const ActualTonnesPerLitre = z.object({
  stockpile_t: EstimateValue,
  fuel_issued_l: z.number().nonnegative(),
  actual_t_per_l: z.number().nonnegative().nullable(),
  below_baseline: z.boolean(),
  top_fuel: z.array(z.object({ equipment_code: z.string(), litres: z.number().nonnegative() })),
});
export type ActualTonnesPerLitre = z.infer<typeof ActualTonnesPerLitre>;

/**
 * A day's production plan (ADD-44, ADD-51, ADD-52). The server totals it. Planned base t/L =
 * expected tonnes ÷ planned fuel. The output block keeps expected (the plan), the forecast after
 * release and the measured figure side by side, never merged (INV-11, INV-15).
 */
// CONTRACT-PROPOSAL (CQ-68)
export const DailyPlan = z.object({
  date: IsoDate,
  note: z.string().nullish(),
  set_by_name: z.string(),
  set_at: IsoDateTime,
  fuel_lines: z.array(FuelPlanLine),
  area_lines: z.array(AreaPlanLine),
  totals: z.object({
    fuel_l: z.number().nonnegative(),
    oil_l: z.number().nonnegative(),
    grease_kg: z.number().nonnegative(),
    expected_t: z.number().nonnegative(),
    /** null while any planned area is not graded (the screen says which). */
    expected_gold_g: z.number().nonnegative().nullable(),
    planned_t_per_l: z.number().nonnegative().nullable(),
  }),
  /** The site's baseline t/L when the plan was read (Settings, E6); null if none is set. */
  baseline_t_per_l: z.number().positive().nullable(),
  output: z.object({
    forecast_t: EstimateValue,
    forecast_gold_g: EstimateValue,
    measured_t: EstimateValue,
  }),
  // CONTRACT-PROPOSAL (CQ-69): ADD-53 what the day actually moved per litre (from the guard's trips).
  actual: ActualTonnesPerLitre.nullish(),
});
export type DailyPlan = z.infer<typeof DailyPlan>;


/** GET /production-plans?from=&to= : the planned days in the period and their sums (a week = sum of its days). */
// CONTRACT-PROPOSAL (CQ-68)
export const ProductionPlanPeriod = z.object({
  from: IsoDate,
  to: IsoDate,
  /** The site's baseline t/L now (Settings, E6), for the planning Preview; null if none is set. */
  baseline_t_per_l: z.number().positive().nullable(),
  days: z.array(DailyPlan),
  totals: z.object({
    fuel_l: z.number().nonnegative(),
    oil_l: z.number().nonnegative(),
    grease_kg: z.number().nonnegative(),
    expected_t: z.number().nonnegative(),
    expected_gold_g: z.number().nonnegative().nullable(),
    planned_t_per_l: z.number().nonnegative().nullable(),
  }),
});
export type ProductionPlanPeriod = z.infer<typeof ProductionPlanPeriod>;

export const ProductionPlanParams = z.object({ from: IsoDate, to: IsoDate });
export type ProductionPlanParams = z.infer<typeof ProductionPlanParams>;

/** PUT /production-plans/{date} (shift.plan): replaces the day's plan until the day is over. */
// CONTRACT-PROPOSAL (CQ-68)
export const SetDailyPlanRequest = z.object({
  note: z.string().optional(),
  fuel_lines: z.array(z.object({ equipment_id: Id, fuel_l: z.number().nonnegative(), oil_l: z.number().nonnegative(), grease_kg: z.number().nonnegative() })),
  area_lines: z.array(z.object({ work_area_id: Id, planned_t: z.number().positive() })),
});
export type SetDailyPlanRequest = z.infer<typeof SetDailyPlanRequest>;

/* ----------------------------------- excavator task plan ----------------------------------- */

export const EXCAVATOR_TASK_KINDS = ["scraping", "loading_tippers", "stockpiling", "road_work", "other"] as const;
export const ExcavatorTaskKind = z.enum(EXCAVATOR_TASK_KINDS);
export type ExcavatorTaskKind = z.infer<typeof ExcavatorTaskKind>;

export const TaskPlanItem = z.object({
  id: Id,
  kind: ExcavatorTaskKind,
  other_text: z.string().nullish(),
  from_at: IsoDateTime,
  to_at: IsoDateTime,
});
export type TaskPlanItem = z.infer<typeof TaskPlanItem>;

/** ADD-48: what the machine does when, during its deployment. Set after release, adjustable during the shift. */
// CONTRACT-PROPOSAL (CQ-68): GET|PUT /deployments/{id}/task-plan
export const DeploymentTaskPlan = z.object({
  deployment_id: Id,
  tasks: z.array(TaskPlanItem),
  set_by_name: z.string().nullable(),
  set_at: IsoDateTime.nullable(),
});
export type DeploymentTaskPlan = z.infer<typeof DeploymentTaskPlan>;

export const SetTaskPlanRequest = z.object({
  tasks: z.array(z.object({ kind: ExcavatorTaskKind, other_text: z.string().optional(), from_at: IsoDateTime, to_at: IsoDateTime })),
});
export type SetTaskPlanRequest = z.infer<typeof SetTaskPlanRequest>;

/* ----------------------------------- fuel against the plan --------------------------------- */

/**
 * ADD-58: a fuel request measured against the machine's allowance for the day: its planned litres
 * plus any extra the Boss approved. Within it the request is approved at once by the System; beyond
 * it (or with no plan) the Boss decides. `committed_l` = litres already issued to that machine that
 * day plus requests approved but not yet received (CQ-71); `remaining_l` = the allowance left.
 */
// CONTRACT-PROPOSAL (CQ-68)
export const FuelPlanCheck = z.object({
  date: IsoDate,
  planned_l: z.number().nonnegative().nullable(),
  committed_l: z.number().nonnegative(),
  remaining_l: z.number().nullable(),
  within: z.boolean(),
  over_l: z.number().nonnegative().nullable(),
});
export type FuelPlanCheck = z.infer<typeof FuelPlanCheck>;
