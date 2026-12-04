import { z } from "zod";
import { CorrectionDecisionRequest } from "../corrections";
import { LocalDateTime } from "./shared";

/** The kinds of value a correctable field holds (the server keeps the authoritative list). */
export const CORRECTION_VALUE_KINDS = ["time", "number", "text"] as const;
export type CorrectionValueKind = (typeof CORRECTION_VALUE_KINDS)[number];

/**
 * Request a correction (INV-21, ADD-09). One text input carries the new value: a Harare local
 * date-time for times, a number for quantities, text otherwise. The record itself is never edited.
 */
export const CorrectionRequestForm = z
  .object({
    kind: z.enum(CORRECTION_VALUE_KINDS),
    field: z.string().min(1, "Choose what to correct"),
    value: z.string().trim().min(1, "Enter the correct value"),
    reason: z.string().trim().min(1, "Say why the record is wrong"),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "time" && !LocalDateTime.safeParse(v.value).success) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "Enter a date and time" });
    }
    if (v.kind === "number") {
      const n = Number(v.value);
      if (!Number.isFinite(n)) ctx.addIssue({ code: "custom", path: ["value"], message: "Enter a number" });
      else if (n < 0) ctx.addIssue({ code: "custom", path: ["value"], message: "Cannot be negative" });
    }
  });
export type CorrectionRequestForm = z.infer<typeof CorrectionRequestForm>;

/** Accept or reject a correction: the note is required either way (INV-21). */
export const CorrectionDecisionForm = CorrectionDecisionRequest.extend({
  note: z.string().trim().min(1, "Explain the decision"),
});
export type CorrectionDecisionForm = z.infer<typeof CorrectionDecisionForm>;
