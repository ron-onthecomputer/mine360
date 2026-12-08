import { z } from "zod";
import { Id, IsoDate, IsoDateTime, PageParams } from "./common";
import { EstimateValue } from "./deployments";
import { OreGradeLabel } from "./planning";

/* ------------------------------------------------------------------------------------------ */
/* Stockpiles, the guard's trip counts and the wash plant (addons-4.md Phase 5)                 */
/* ADD-46, ADD-47, ADD-49, ADD-50, ADD-53                                                       */
/* ------------------------------------------------------------------------------------------ */

/** ADD-46: a named pile of High or Low grade ore. An archived pile takes no more trips. */
// CONTRACT-PROPOSAL (CQ-69)
export const Stockpile = z.object({
  id: Id,
  name: z.string(),
  grade: OreGradeLabel,
  active: z.boolean(),
  created_by_name: z.string(),
  created_at: IsoDateTime,
});
export type Stockpile = z.infer<typeof Stockpile>;

/** POST /stockpiles (shift.plan). */
export const CreateStockpileRequest = z.object({ name: z.string().trim().min(1).max(60), grade: OreGradeLabel });
export type CreateStockpileRequest = z.infer<typeof CreateStockpileRequest>;

/**
 * ADD-49: one tap of the guard's "+1 trip", or the reversal of one ("Undo last", never an edit).
 * `tapped_at` is the device's time of the tap; `recorded_at` when the server got it (it may come
 * later from the offline outbox, INV-22).
 */
// CONTRACT-PROPOSAL (CQ-69)
export const TripCount = z.object({
  id: Id,
  client_id: z.string(),
  pile_id: Id,
  kind: z.enum(["trip", "undo"]),
  /** For an undo: the trip it reverses. */
  reverses_id: Id.nullish(),
  tapped_at: IsoDateTime,
  recorded_at: IsoDateTime,
  counted_by_name: z.string(),
  /** A trip that a later undo reversed. */
  undone: z.boolean(),
});
export type TripCount = z.infer<typeof TripCount>;

/** POST /trip-counts (trip.count). Rides the offline outbox (INV-22 extended by ADD-49). */
// CONTRACT-PROPOSAL (CQ-69)
export const CreateTripCountRequest = z
  .object({
    client_id: z.string().min(1),
    pile_id: Id,
    kind: z.enum(["trip", "undo"]),
    /** For an undo: the client_id of the guard's trip being reversed. */
    reverses_client_id: z.string().optional(),
    tapped_at: IsoDateTime,
  })
  .superRefine((value, ctx) => {
    if (value.kind === "undo" && !value.reverses_client_id) {
      ctx.addIssue({ code: "custom", path: ["reverses_client_id"], message: "Say which trip is undone" });
    }
  });
export type CreateTripCountRequest = z.infer<typeof CreateTripCountRequest>;

export const TripCountListParams = PageParams.extend({ date: IsoDate.optional(), pile_id: Id.optional() });
export type TripCountListParams = z.infer<typeof TripCountListParams>;

/** ADD-50: the designed carry capacity of the tippers released that day, averaged. */
export const CarryCapacity = z.object({
  avg_t: z.number().positive().nullable(),
  tippers: z.array(z.object({ code: z.string(), designed_capacity_t: z.number().positive().nullable() })),
  assumptions: z.array(z.string()),
});
export type CarryCapacity = z.infer<typeof CarryCapacity>;

/**
 * ADD-46: one pile's day. Trips are net of undos. The estimate = trips × the average carry capacity
 * (kind "count_estimate", its assumptions listed); a measured survey stands beside it, never merged
 * (INV-11). Fed = plant_fed records from this pile.
 */
export const StockpileDay = z.object({
  pile: Stockpile,
  trips: z.number().int().nonnegative(),
  last_trip_at: IsoDateTime.nullable(),
  estimated_t: EstimateValue,
  measured_t: EstimateValue,
  fed_t: z.number().nonnegative().nullable(),
});
export type StockpileDay = z.infer<typeof StockpileDay>;

/** GET /stockpiles/summary?date= */
// CONTRACT-PROPOSAL (CQ-69)
export const StockpileSummary = z.object({
  date: IsoDate,
  carry_capacity: CarryCapacity,
  piles: z.array(StockpileDay),
  totals: z.object({ trips: z.number().int().nonnegative(), estimated_t: EstimateValue, measured_t: EstimateValue }),
});
export type StockpileSummary = z.infer<typeof StockpileSummary>;

export const StockpileSummaryParams = z.object({ date: IsoDate });
export type StockpileSummaryParams = z.infer<typeof StockpileSummaryParams>;

/**
 * ADD-47: a wash plant entry for a day: source pile, tonnes fed, hours run, grams recovered. A value
 * not measured is null and the entry says why ("Not measured — reason", INV-10). Fed and gold are
 * also kept as their own stage records (plant_fed, gold_recovered; INV-16).
 */
// CONTRACT-PROPOSAL (CQ-69)
export const WashPlantRun = z.object({
  id: Id,
  date: IsoDate,
  source_pile: z.object({ id: Id, name: z.string(), grade: OreGradeLabel }),
  tonnes_fed: z.number().nonnegative().nullable(),
  hours_run: z.number().nonnegative().nullable(),
  gold_g: z.number().nonnegative().nullable(),
  missing_reason: z.string().nullish(),
  note: z.string().nullish(),
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type WashPlantRun = z.infer<typeof WashPlantRun>;

/** POST /wash-plant-runs (production.record). A value left out needs a reason. */
// CONTRACT-PROPOSAL (CQ-69)
export const CreateWashPlantRunRequest = z.object({
  date: IsoDate,
  source_pile_id: Id,
  tonnes_fed: z.number().nonnegative().optional(),
  hours_run: z.number().nonnegative().max(24).optional(),
  gold_g: z.number().nonnegative().optional(),
  missing_reason: z.string().optional(),
  note: z.string().optional(),
});
export type CreateWashPlantRunRequest = z.infer<typeof CreateWashPlantRunRequest>;

export const WashPlantRunListParams = PageParams.extend({ from: IsoDate.optional(), to: IsoDate.optional() });
export type WashPlantRunListParams = z.infer<typeof WashPlantRunListParams>;

/** POST /equipment/{id}/carry-capacity (equipment.register.edit): a tipper's designed capacity (ADD-50). */
// CONTRACT-PROPOSAL (CQ-69)
export const SetCarryCapacityRequest = z.object({ designed_capacity_t: z.number().positive().max(100) });
export type SetCarryCapacityRequest = z.infer<typeof SetCarryCapacityRequest>;
