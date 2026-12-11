import { z } from "zod";
import { CleanWeighingKind } from "../wash-plant";
import { LocalDateTime } from "./shared";

/** A decimal typed as text: "" stays empty (not configured / not entered), never 0. */
export const decimalText = (message = "A number, 0 or more") =>
  z
    .string()
    .trim()
    .regex(/^(\d+(\.\d{1,3})?)?$/, message);

const required = (message: string) => decimalText().refine((v) => v !== "", message);

/** ADD-69: the plant's figures. An empty box is "Not configured". */
export const WashPlantSettingsForm = z
  .object({
    throughput_tph: decimalText(),
    loading_capacity_tph: decimalText(),
    planned_stoppage_h: decimalText(),
    recovery_pct: decimalText(),
  })
  .superRefine((v, ctx) => {
    for (const key of ["throughput_tph", "loading_capacity_tph"] as const) {
      if (v[key] !== "" && Number(v[key]) <= 0) ctx.addIssue({ code: "custom", path: [key], message: "More than 0, or leave it empty" });
    }
    if (v.planned_stoppage_h !== "" && Number(v.planned_stoppage_h) > 24) ctx.addIssue({ code: "custom", path: ["planned_stoppage_h"], message: "At most 24 h" });
    if (v.recovery_pct !== "" && (Number(v.recovery_pct) <= 0 || Number(v.recovery_pct) > 100)) {
      ctx.addIssue({ code: "custom", path: ["recovery_pct"], message: "Between 0 and 100 %" });
    }
  });
export type WashPlantSettingsForm = z.infer<typeof WashPlantSettingsForm>;

/** ADD-69: a shift's target. `max_t` is the limiting factor's tonnes, for the note rule (the server decides). */
export const WashPlantTargetForm = z
  .object({
    pile_id: z.string().min(1, "Choose the pile"),
    planned_feed_t: required("Enter the planned feed"),
    planned_processed_t: required("Enter the planned processed tonnes"),
    note: z.string().trim().max(500, "At most 500 characters").optional(),
    max_t: z.number().nullable(),
  })
  .superRefine((v, ctx) => {
    if (Number(v.planned_processed_t) > Number(v.planned_feed_t)) {
      ctx.addIssue({ code: "custom", path: ["planned_processed_t"], message: "Cannot be more than the planned feed" });
    }
    if (v.max_t !== null && Number(v.planned_feed_t) > v.max_t && !v.note?.trim()) {
      ctx.addIssue({ code: "custom", path: ["note"], message: `Above the limit (${v.max_t} t): say why it is possible` });
    }
  });
export type WashPlantTargetForm = z.infer<typeof WashPlantTargetForm>;

/** ADD-70: plan a gold recovery and cleaning. */
export const CleanProductionForm = z.object({
  planned_date: z.iso.date({ error: "Choose the date" }),
  planned_start: LocalDateTime,
  run_ids: z.array(z.string()).min(1, "Choose at least one wash plant run"),
  people_ids: z.array(z.string()).min(1, "Choose who will do it"),
  source_material: z.string().trim().max(200).optional(),
});
export type CleanProductionForm = z.infer<typeof CleanProductionForm>;

export const CleanTimeForm = z.object({ occurred_at: LocalDateTime, interruptions: z.string().trim().max(500).optional() });
export type CleanTimeForm = z.infer<typeof CleanTimeForm>;

export const CleanWeighingForm = z
  .object({
    kind: CleanWeighingKind,
    quantity: required("Enter the weight"),
    method: z.string().trim().min(1, "Say how it was weighed (scale)").max(200),
    place: z.string().trim().max(200).optional(),
    evidence: z.string().trim().max(300).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "concentrate" && !v.place?.trim()) ctx.addIssue({ code: "custom", path: ["place"], message: "Say where the concentrate was weighed" });
  });
export type CleanWeighingForm = z.infer<typeof CleanWeighingForm>;

export const CleanExplanationForm = z.object({ explanation: z.string().trim().min(5, "Explain the difference").max(1000) });
export type CleanExplanationForm = z.infer<typeof CleanExplanationForm>;

export const CleanHandoverForm = z.object({
  received_by_id: z.string().min(1, "Choose who receives it"),
  destination: z.string().trim().min(1, "Say where it goes").max(200),
  occurred_at: LocalDateTime,
});
export type CleanHandoverForm = z.infer<typeof CleanHandoverForm>;
