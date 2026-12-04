import { z } from "zod";
import { Id, IsoDateTime, PageParams } from "./common";

/** A corrected value: corrections carry JSON scalars (times, numbers, text, flags). */
export const CorrectionValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type CorrectionValue = z.infer<typeof CorrectionValue>;

export const CORRECTION_DECISIONS = ["pending", "accepted", "rejected"] as const;
export const CorrectionDecision = z.enum(CORRECTION_DECISIONS);
export type CorrectionDecision = z.infer<typeof CorrectionDecision>;

/** Corrections never edit in place; the original and the decision trail are kept (INV-21). */
export const Correction = z.object({
  id: Id,
  target_type: z.string(),
  target_id: Id,
  // CONTRACT-PROPOSAL (CQ-51): what the record is, in words ("EX 01 · Work started"); ADD-09.
  target_label: z.string().nullish(),
  field: z.string(),
  old_value: CorrectionValue,
  new_value: CorrectionValue,
  reason: z.string(),
  requested_by_name: z.string(),
  requested_at: IsoDateTime,
  decision: CorrectionDecision,
  decided_by_name: z.string().nullish(),
  decision_note: z.string().nullish(),
  // CONTRACT-PROPOSAL (CQ-51): the caller asked for it, so they can never decide it (INV-21).
  requested_by_me: z.boolean().nullish(),
});
export type Correction = z.infer<typeof Correction>;

// CONTRACT-PROPOSAL: POST /corrections body not spelled out. Proposed below (old_value is read by
// the server from the record); response = Correction.
export const CreateCorrectionRequest = z.object({
  target_type: z.string().min(1),
  target_id: Id,
  field: z.string().min(1),
  new_value: CorrectionValue,
  reason: z.string().trim().min(1),
});
export type CreateCorrectionRequest = z.infer<typeof CreateCorrectionRequest>;

/** POST /corrections/{id}/decision. A requester cannot decide their own request (server-enforced). */
export const CorrectionDecisionRequest = z.object({
  decision: z.enum(["accepted", "rejected"]),
  note: z.string().trim().min(1),
});
export type CorrectionDecisionRequest = z.infer<typeof CorrectionDecisionRequest>;

export const CorrectionListParams = PageParams.extend({
  // CONTRACT-PROPOSAL: filters not listed; proposed decision + target.
  decision: CorrectionDecision.optional(),
  target_type: z.string().optional(),
  target_id: Id.optional(),
});
export type CorrectionListParams = z.infer<typeof CorrectionListParams>;
