import { z } from "zod";
import { PersonRef } from "./attendance";
import { Id, IsoDate, IsoDateTime, PageParams } from "./common";
import { EstimateValue } from "./deployments";
import { OreGradeLabel } from "./planning";
import { ShiftKind } from "./shifts";

/* ------------------------------------------------------------------------------------------ */
/* Wash plant shift targets (ADD-69) and the clean production record (ADD-70)                   */
/* additions.md Phase 4. CONTRACT-PROPOSAL (CQ-74)                                             */
/* ------------------------------------------------------------------------------------------ */

/**
 * The plant's configured figures. A null figure is "Not configured" (never a made-up default on a
 * dashboard). Throughput and recovery start from our documented defaults (additions.md §F) and the
 * Site manager confirms or corrects them against the observed figures.
 */
// CONTRACT-PROPOSAL (CQ-74): GET /wash-plant/settings, PUT /wash-plant/settings (shift.target)
export const WashPlantSettings = z.object({
  /** Sustained plant throughput (t/h). */
  throughput_tph: z.number().positive().nullable(),
  /** How fast the plant can be loaded and fed (t/h). */
  loading_capacity_tph: z.number().positive().nullable(),
  /** Planned breaks and stoppages per shift (h). */
  planned_stoppage_h: z.number().nonnegative().nullable(),
  /** Gold recovery assumption (%), always shown as an assumption. */
  recovery_pct: z.number().positive().max(100).nullable(),
  version: z.number().int().nonnegative(),
  updated_by_name: z.string().nullable(),
  updated_at: IsoDateTime.nullable(),
});
export type WashPlantSettings = z.infer<typeof WashPlantSettings>;

export const UpdateWashPlantSettingsRequest = z.object({
  throughput_tph: z.number().positive().max(1000).nullable(),
  loading_capacity_tph: z.number().positive().max(1000).nullable(),
  planned_stoppage_h: z.number().nonnegative().max(24).nullable(),
  recovery_pct: z.number().positive().max(100).nullable(),
  version: z.number().int().nonnegative(),
});
export type UpdateWashPlantSettingsRequest = z.infer<typeof UpdateWashPlantSettingsRequest>;

export const WASH_PLANT_LIMIT_FACTORS = ["stockpile", "throughput", "loading_capacity"] as const;
export const WashPlantLimitFactor = z.enum(WASH_PLANT_LIMIT_FACTORS);
export type WashPlantLimitFactor = z.infer<typeof WashPlantLimitFactor>;

/** One limit on what the shift can process: the tonnes it allows, or null when not configured. */
export const WashPlantLimit = z.object({
  factor: WashPlantLimitFactor,
  max_t: z.number().nonnegative().nullable(),
  configured: z.boolean(),
  basis: z.string(),
});
export type WashPlantLimit = z.infer<typeof WashPlantLimit>;

/** A figure observed from the plant's own records, shown beside the configured one. */
export const ObservedFigure = z.object({
  value: z.number().nonnegative().nullable(),
  /** Runs it was worked out from. */
  runs: z.number().int().nonnegative(),
  assumptions: z.array(z.string()),
});
export type ObservedFigure = z.infer<typeof ObservedFigure>;

export const PileRef = z.object({ id: Id, name: z.string(), grade: OreGradeLabel });
export type PileRef = z.infer<typeof PileRef>;

/**
 * ADD-69: the four limits for one shift and pile, and the one that binds (the lowest). Observed
 * rate = median of tonnes fed ÷ hours run over the last 14 days of runs; observed recovery = gold
 * recovered ÷ (tonnes fed × the pile's grade).
 */
// CONTRACT-PROPOSAL (CQ-74): GET /wash-plant/limits?shift_id=&pile_id=
export const WashPlantLimits = z.object({
  shift_id: Id,
  date: IsoDate,
  pile: PileRef.nullable(),
  stockpile_available_t: EstimateValue,
  shift_h: z.number().nonnegative(),
  planned_stoppage_h: z.number().nonnegative().nullable(),
  operating_h: z.number().nonnegative(),
  throughput_tph: z.number().positive().nullable(),
  observed_tph: ObservedFigure,
  loading_capacity_tph: z.number().positive().nullable(),
  recovery_pct: z.number().positive().nullable(),
  observed_recovery_pct: ObservedFigure,
  /** The pile's grade from the latest ore grading of its label (g/t); null when none. */
  pile_grade_g_per_t: z.number().nonnegative().nullable(),
  grade_basis: z.string(),
  limits: z.array(WashPlantLimit),
  limiting_factor: WashPlantLimitFactor.nullable(),
  max_processable_t: z.number().nonnegative().nullable(),
});
export type WashPlantLimits = z.infer<typeof WashPlantLimits>;

export const WashPlantLimitsParams = z.object({ shift_id: Id, pile_id: Id.optional() });
export type WashPlantLimitsParams = z.infer<typeof WashPlantLimitsParams>;

/** ADD-69: the Site manager's target for one shift, with the limits as they stood when set. */
export const WashPlantTarget = z.object({
  shift_id: Id,
  pile: PileRef,
  planned_feed_t: z.number().nonnegative(),
  planned_processed_t: z.number().nonnegative(),
  note: z.string().nullable(),
  limiting_factor: WashPlantLimitFactor.nullable(),
  max_processable_t: z.number().nonnegative().nullable(),
  /** processed × the pile's grade × the recovery assumption (kind "expected"). */
  expected_gold_g: EstimateValue,
  set_by_name: z.string(),
  set_at: IsoDateTime,
});
export type WashPlantTarget = z.infer<typeof WashPlantTarget>;

/** PUT /wash-plant/targets/{shift_id} (shift.target). Above the limiting factor's tonnes, a note is required. */
// CONTRACT-PROPOSAL (CQ-74)
export const SetWashPlantTargetRequest = z.object({
  pile_id: Id,
  planned_feed_t: z.number().nonnegative().max(100000),
  planned_processed_t: z.number().nonnegative().max(100000),
  note: z.string().max(500).optional(),
});
export type SetWashPlantTargetRequest = z.infer<typeof SetWashPlantTargetRequest>;

export const WashPlantShiftRow = z.object({
  shift: z.object({ id: Id, kind: ShiftKind, starts_at: IsoDateTime, ends_at: IsoDateTime }),
  target: WashPlantTarget.nullable(),
});
export type WashPlantShiftRow = z.infer<typeof WashPlantShiftRow>;

/**
 * ADD-69: the day's targets (the sum of its shifts) against what was recorded. Fed comes from the
 * wash plant runs, processed from "processed" stage records (measured), never from camera scoops.
 */
// CONTRACT-PROPOSAL (CQ-74): GET /wash-plant/day?date=
export const WashPlantDay = z.object({
  date: IsoDate,
  shifts: z.array(WashPlantShiftRow),
  /** Null until any shift of the day has a target. */
  target_feed_t: z.number().nonnegative().nullable(),
  target_processed_t: z.number().nonnegative().nullable(),
  actual_fed_t: EstimateValue,
  actual_processed_t: EstimateValue,
  expected_gold_g: EstimateValue,
  measured_gold_g: EstimateValue,
});
export type WashPlantDay = z.infer<typeof WashPlantDay>;

export const WashPlantDayParams = z.object({ date: IsoDate });
export type WashPlantDayParams = z.infer<typeof WashPlantDayParams>;

/* --------------------------------- clean production (ADD-70) ------------------------------ */

export const CLEAN_PRODUCTION_STATUSES = ["planned", "in_progress", "finished", "handed_over"] as const;
export const CleanProductionStatus = z.enum(CLEAN_PRODUCTION_STATUSES);
export type CleanProductionStatus = z.infer<typeof CleanProductionStatus>;

/** Concentrate is weighed in kg and is never gold; gold recovered and cleaned gold in g. */
export const CLEAN_WEIGHING_KINDS = ["concentrate", "gold_recovered", "cleaned_gold"] as const;
export const CleanWeighingKind = z.enum(CLEAN_WEIGHING_KINDS);
export type CleanWeighingKind = z.infer<typeof CleanWeighingKind>;

export const CleanWeighing = z.object({
  id: Id,
  kind: CleanWeighingKind,
  quantity: z.number().nonnegative(),
  unit: z.enum(["kg", "g"]),
  method: z.string(),
  /** Where it was weighed. */
  place: z.string().nullable(),
  evidence: z.string().nullable(),
  weighed_by_name: z.string(),
  weighed_at: IsoDateTime,
  /** A different person verifies (never the one who weighed). */
  verified_by_name: z.string().nullable(),
  verified_at: IsoDateTime.nullable(),
});
export type CleanWeighing = z.infer<typeof CleanWeighing>;

export const CleanProductionRun = z.object({
  id: Id,
  date: IsoDate,
  pile: PileRef,
  tonnes_fed: z.number().nonnegative().nullable(),
  /** The run log's gold figure, shown beside the weighed gold, never merged. */
  gold_g: z.number().nonnegative().nullable(),
});
export type CleanProductionRun = z.infer<typeof CleanProductionRun>;

export const CleanProductionHandover = z.object({
  released_by_name: z.string(),
  received_by: PersonRef,
  handed_at: IsoDateTime,
  destination: z.string(),
});
export type CleanProductionHandover = z.infer<typeof CleanProductionHandover>;

export const CleanProductionDifference = z.object({
  kind: z.enum(["recovered_vs_expected", "cleaned_vs_recovered"]),
  message: z.string(),
});
export type CleanProductionDifference = z.infer<typeof CleanProductionDifference>;

/**
 * ADD-70: gold recovery and cleaning, linked to wash plant runs. No purity, sale value or smelting.
 * The handover needs both gold weighings verified and, where a difference is flagged, an
 * explanation.
 */
// CONTRACT-PROPOSAL (CQ-74): GET|POST /clean-production, GET /clean-production/{id}
export const CleanProductionRecord = z.object({
  id: Id,
  status: CleanProductionStatus,
  planned_date: IsoDate,
  planned_start_at: IsoDateTime,
  people: z.array(PersonRef),
  runs: z.array(CleanProductionRun),
  source_material: z.string().nullable(),
  expected_gold_g: EstimateValue,
  started_at: IsoDateTime.nullable(),
  finished_at: IsoDateTime.nullable(),
  interruptions: z.string().nullable(),
  weighings: z.array(CleanWeighing),
  handover: CleanProductionHandover.nullable(),
  differences: z.array(CleanProductionDifference),
  explanation: z.string().nullable(),
  planned_by_name: z.string(),
  created_at: IsoDateTime,
});
export type CleanProductionRecord = z.infer<typeof CleanProductionRecord>;

export const CleanProductionListParams = PageParams.extend({ from: IsoDate.optional(), to: IsoDate.optional() });
export type CleanProductionListParams = z.infer<typeof CleanProductionListParams>;

export const CreateCleanProductionRequest = z.object({
  planned_date: IsoDate,
  planned_start_at: IsoDateTime,
  run_ids: z.array(Id).min(1),
  people_ids: z.array(Id).min(1),
  source_material: z.string().max(200).optional(),
});
export type CreateCleanProductionRequest = z.infer<typeof CreateCleanProductionRequest>;

/** POST /clean-production/{id}/start | /finish */
export const CleanProductionTimeRequest = z.object({ occurred_at: IsoDateTime, interruptions: z.string().max(500).optional() });
export type CleanProductionTimeRequest = z.infer<typeof CleanProductionTimeRequest>;

/** POST /clean-production/{id}/weighings */
export const RecordCleanWeighingRequest = z.object({
  kind: CleanWeighingKind,
  quantity: z.number().nonnegative().max(1_000_000),
  method: z.string().trim().min(1).max(200),
  place: z.string().max(200).optional(),
  evidence: z.string().max(300).optional(),
});
export type RecordCleanWeighingRequest = z.infer<typeof RecordCleanWeighingRequest>;

/** POST /clean-production/{id}/explanation */
export const ExplainCleanProductionRequest = z.object({ explanation: z.string().trim().min(5).max(1000) });
export type ExplainCleanProductionRequest = z.infer<typeof ExplainCleanProductionRequest>;

/** POST /clean-production/{id}/handover: released by the caller to a different person. */
export const HandOverCleanProductionRequest = z.object({
  received_by_id: Id,
  destination: z.string().trim().min(1).max(200),
  occurred_at: IsoDateTime,
});
export type HandOverCleanProductionRequest = z.infer<typeof HandOverCleanProductionRequest>;
