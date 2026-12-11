import { z } from "zod";
import { CreateDelayNoteRequest, CreateProblemReportRequest } from "../field-reports";
import { LocalDateTime } from "./shared";

/**
 * Field reports are saved on the phone and may reach the server much later (INV-22), so the form
 * catches what the server would reject: a time in the future (`not_after` = now when the form
 * opened, local Harare time).
 */
export const NotAfterContext = z.object({ not_after: LocalDateTime.optional() });

function notInFuture(value: { not_after?: string }, time: string, ctx: z.RefinementCtx) {
  if (value.not_after && time && time > value.not_after) {
    ctx.addIssue({ code: "custom", path: ["occurred_at"], message: "Cannot be in the future" });
  }
}

/** "Data URL of a JPEG" — photos are compressed on the phone before saving (≤ 1600 px, JPEG 0.7). */
export const PhotoDataUrl = z.string().regex(/^data:image\/(jpeg|png|webp);base64,/, "Choose a photo");

/** Report problem (employee, supervisor). Location is optional and only sent when the user agrees. */
export const ProblemReportForm = CreateProblemReportRequest.pick({ description: true })
  .extend({
    // CONTRACT-PROPOSAL (CQ-36): what kind of problem; the Safety stop has its own button.
    kind: z.enum(["problem", "breakdown", "unsafe_condition"]),
    description: z
      .string()
      .trim()
      .min(5, "Describe the problem in a few words")
      .max(2000, "Keep it under 2000 characters"),
    occurred_at: LocalDateTime,
    photo: PhotoDataUrl.optional(),
    /** The machine it is about; a breakdown needs one so it shows as broken (ADD-03). */
    equipment_id: z.string(),
    machine_known: z.boolean(),
    share_location: z.boolean(),
  })
  .extend(NotAfterContext.shape)
  .superRefine((v, ctx) => {
    notInFuture(v, v.occurred_at, ctx);
    if (v.kind === "breakdown" && v.machine_known && !v.equipment_id) {
      ctx.addIssue({ code: "custom", path: ["equipment_id"], message: "Choose the machine that broke down" });
    }
  });
export type ProblemReportForm = z.infer<typeof ProblemReportForm>;

/** Delay note on a deployment (supervisor). */
export const DelayNoteForm = CreateDelayNoteRequest.pick({ deployment_id: true })
  .extend({
    deployment_id: z.string().min(1, "Choose the deployment"),
    reason: z.string().trim().min(3, "Say what caused the delay").max(1000, "Keep it under 1000 characters"),
    occurred_at: LocalDateTime,
  })
  .extend(NotAfterContext.shape)
  .superRefine((v, ctx) => notInFuture(v, v.occurred_at, ctx));
export type DelayNoteForm = z.infer<typeof DelayNoteForm>;

/** Receipt upload against my cash request (online only). The currency is the request's. */
export const ReceiptUploadForm = z.object({
  amount: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, "Enter the amount, e.g. 18.50")
    .refine((v) => Number(v) > 0, "More than 0"),
  file: z
    .instanceof(Blob, { message: "Take or choose a photo of the receipt" })
    .refine((f) => f.size <= 5_000_000, "At most 5 MB"),
  // ADD-28: a receipt or a supplier's invoice (PDF or photo).
  kind: z.enum(["receipt", "invoice"]),
});
export type ReceiptUploadForm = z.infer<typeof ReceiptUploadForm>;

/**
 * Safety stop (SCP-13): one extra tap to confirm; saying what is dangerous is optional so the
 * button works in a hurry. Sent as a critical problem report through the outbox (INV-22).
 */
export const SafetyStopForm = z.object({
  note: z.string().trim().max(500, "Keep it under 500 characters"),
});
export type SafetyStopForm = z.infer<typeof SafetyStopForm>;

/** Resolve a problem report: say what was done (CQ-41). */
export const ResolveProblemForm = z.object({
  note: z.string().trim().min(3, "Say what was done to fix it").max(1000, "Keep it under 1000 characters"),
});
export type ResolveProblemForm = z.infer<typeof ResolveProblemForm>;

/** ADD-77: the recorded cause, what it affected, who owns the fix and by when. Nothing is guessed. */
export const ProblemLossForm = z.object({
  cause: z.string().trim().min(3, "Say what caused it").max(300),
  affected: z.string().trim().min(2, "Say which machine, place or process").max(200),
  owner_id: z.string().min(1, "Choose who owns the fix"),
  corrective_action: z.string().trim().min(3, "Say what will be done").max(500),
  expected_resolution_at: LocalDateTime,
});
export type ProblemLossForm = z.infer<typeof ProblemLossForm>;

/** ADD-76: hand a machine to another operator mid-shift; the reason is required. */
export const ChangeOperatorForm = z.object({
  operator_id: z.string().min(1, "Choose the new operator"),
  occurred_at: LocalDateTime,
  reason: z.string().trim().min(3, "Say why the operator changes").max(300),
});
export type ChangeOperatorForm = z.infer<typeof ChangeOperatorForm>;
