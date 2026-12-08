import { z } from "zod";
import { OreGradeLabel } from "../planning";
import { formNumber } from "./shared";

/** ADD-46: a new pile, High or Low grade. */
export const StockpileForm = z.object({
  name: z.string().trim().min(1, "Name the pile").max(60, "At most 60 characters"),
  grade: OreGradeLabel,
});
export type StockpileForm = z.infer<typeof StockpileForm>;

/** An optional measured value: NaN (empty) = not measured. */
const optional = (max?: number) =>
  z
    .union([z.number(), z.nan()])
    .refine((n) => Number.isNaN(n) || n >= 0, "Cannot be negative")
    .refine((n) => Number.isNaN(n) || max === undefined || n <= max, max === undefined ? "" : `At most ${max}`);

/**
 * ADD-47: the wash plant's entry: source pile, tonnes fed, hours run, grams recovered. A value left
 * empty is "not measured" and needs a reason (INV-10); 0 is a real measurement.
 */
export const WashPlantRunForm = z
  .object({
    source_pile_id: z.string().min(1, "Choose the source pile"),
    tonnes_fed: optional(),
    hours_run: optional(24),
    gold_g: optional(),
    missing_reason: z.string().trim().max(300, "Keep it under 300 characters").optional(),
    note: z.string().trim().max(300, "Keep it under 300 characters").optional(),
  })
  .superRefine((v, ctx) => {
    const missing = [v.tonnes_fed, v.hours_run, v.gold_g].some((n) => Number.isNaN(n));
    if (missing && !v.missing_reason?.trim()) {
      ctx.addIssue({ code: "custom", path: ["missing_reason"], message: "Say why a value was not measured" });
    }
  });
export type WashPlantRunForm = z.infer<typeof WashPlantRunForm>;

/** ADD-50: an existing tipper's designed carry capacity. */
export const CarryCapacityForm = z.object({
  designed_capacity_t: formNumber("Enter the tonnes").refine((n) => n > 0 && n <= 100, "Between 0 and 100 t"),
});
export type CarryCapacityForm = z.infer<typeof CarryCapacityForm>;
