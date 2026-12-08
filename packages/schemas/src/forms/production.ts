import { z } from "zod";
import { IsoDate } from "../common";
import { CreateMaterialRecordRequest } from "../production";
import { formNumber, LocalDateTime } from "./shared";

/**
 * One material record for one stage (INV-16). Gold recovered is weighed in grams; bulk material
 * is in tonnes or m³. Each stage is entered on its own; nothing is carried to the next stage.
 */
export const MaterialRecordForm = CreateMaterialRecordRequest.extend({
  quantity: formNumber("Enter the quantity").pipe(z.number().nonnegative("0 or more")),
  method: z.string().trim().min(3, "Say how it was measured (e.g. weighbridge tickets)").max(200, "At most 200 characters"),
  from_section: z.string().trim().max(80, "At most 80 characters"),
  to_section: z.string().trim().max(80, "At most 80 characters"),
  /** "" = not linked to an earlier record. */
  linked_from_id: z.string(),
  occurred_at: LocalDateTime,
  reporting_period: IsoDate.or(z.literal("")).refine((v) => v !== "", "Choose the reporting day"),
  /** Now in Harare local time: records may not be in the future. */
  now: LocalDateTime.optional(),
  /** ADD-45: "" = no pile; required for stockpiled and plant_fed. */
  pile_id: z.string(),
}).superRefine((v, ctx) => {
  if ((v.stage === "stockpiled" || v.stage === "plant_fed") && !v.pile_id) {
    ctx.addIssue({ code: "custom", path: ["pile_id"], message: v.stage === "stockpiled" ? "Choose the pile it went to" : "Choose the pile it came from" });
  }
  if (v.stage === "gold_recovered" && v.unit !== "g") {
    ctx.addIssue({ code: "custom", path: ["unit"], message: "Gold recovered is weighed in grams (g)" });
  }
  if (v.stage !== "gold_recovered" && v.unit === "g") {
    ctx.addIssue({ code: "custom", path: ["unit"], message: "Use t or m³ for material" });
  }
  if (v.now && v.occurred_at > v.now) {
    ctx.addIssue({ code: "custom", path: ["occurred_at"], message: "Cannot be in the future" });
  }
});
export type MaterialRecordForm = z.input<typeof MaterialRecordForm>;
export type MaterialRecordFormValues = z.output<typeof MaterialRecordForm>;
