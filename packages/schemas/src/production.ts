import { z } from "zod";
import { Id, IsoDateTime, Money, PageParams, PeriodParams } from "./common";

// CONTRACT-PROPOSAL (CQ-69): ADD-45 excavated → loaded to tipper → stockpiled (on a pile) → fed to the
// wash plant (from a pile) → processed → gold. "delivered" became "stockpiled".
export const MATERIAL_STAGES = ["excavated", "loaded_to_tipper", "stockpiled", "plant_fed", "processed", "gold_recovered"] as const;
export const MaterialStage = z.enum(MATERIAL_STAGES);
export type MaterialStage = z.infer<typeof MaterialStage>;

export const MaterialUnit = z.enum(["t", "m3", "g"]);
export type MaterialUnit = z.infer<typeof MaterialUnit>;

/** Each stage is its own record; one stage never becomes the next automatically (INV-16). */
export const MaterialRecord = z.object({
  id: Id,
  stage: MaterialStage,
  quantity: z.number().nonnegative(),
  unit: MaterialUnit,
  method: z.string(),
  from_section: z.string().nullish(),
  to_section: z.string().nullish(),
  linked_from_id: Id.nullish(),
  confirmed_by_name: z.string(),
  occurred_at: IsoDateTime,
  reporting_period: z.string(),
  // CONTRACT-PROPOSAL (CQ-69): the pile a stockpiled record went to, or a plant_fed record came from.
  pile: z.object({ id: Id, name: z.string() }).nullish(),
  // CONTRACT-PROPOSAL (CQ-69): the wash plant entry that recorded it (ADD-47).
  wash_run_id: Id.nullish(),
});
export type MaterialRecord = z.infer<typeof MaterialRecord>;

// CONTRACT-PROPOSAL: POST /material-records body not spelled out. Proposed = MaterialRecord minus
// server-set fields (id, confirmed_by_name); response = MaterialRecord.
export const CreateMaterialRecordRequest = z.object({
  stage: MaterialStage,
  quantity: z.number().nonnegative(),
  unit: MaterialUnit,
  method: z.string().trim().min(1),
  from_section: z.string().optional(),
  to_section: z.string().optional(),
  linked_from_id: Id.optional(),
  occurred_at: IsoDateTime,
  reporting_period: z.string().min(1),
  // CONTRACT-PROPOSAL (CQ-69): required for stockpiled and plant_fed (ADD-45).
  pile_id: Id.optional(),
});
export type CreateMaterialRecordRequest = z.infer<typeof CreateMaterialRecordRequest>;

export const MaterialRecordListParams = PageParams.extend({
  // CONTRACT-PROPOSAL: filters not listed; proposed stage + period.
  stage: MaterialStage.optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
});
export type MaterialRecordListParams = z.infer<typeof MaterialRecordListParams>;

// CONTRACT-PROPOSAL: GET /production/funnel response not spelled out. Proposed: one entry per
// stage in order; quantity is null when nothing was recorded (missing stays missing, INV-10).
export const ProductionFunnel = z.object({
  from: IsoDateTime,
  to: IsoDateTime,
  stages: z.array(
    z.object({
      stage: MaterialStage,
      quantity: z.number().nonnegative().nullable(),
      unit: MaterialUnit,
    }),
  ),
});
export type ProductionFunnel = z.infer<typeof ProductionFunnel>;

// CONTRACT-PROPOSAL: GET /reports/cost-per-tonne response not spelled out. Proposed: uses measured
// processed tonnes for the same period and lists the included cost categories (INV-19).
export const CostPerTonne = z.object({
  from: IsoDateTime,
  to: IsoDateTime,
  total_cost: Money,
  processed_t: z.number().nonnegative().nullable(),
  cost_per_tonne: Money.nullable(),
  included_costs: z.array(z.string()),
});
export type CostPerTonne = z.infer<typeof CostPerTonne>;

export const ProductionPeriodParams = PeriodParams;
export type ProductionPeriodParams = z.infer<typeof ProductionPeriodParams>;
