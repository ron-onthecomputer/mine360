import { z } from "zod";
import { IsoDateTime } from "./common";

// CONTRACT-PROPOSAL (CQ-49): GET|PUT /safety-rules, POST /safety-rules/acknowledge (ADD-12). The PM edits
// the site's rules; each change is a new version every employee confirms again.
export const SafetyRules = z.object({
  version: z.number().int().nonnegative(),
  rules: z.array(z.string()),
  updated_by_name: z.string().nullable(),
  updated_at: IsoDateTime.nullable(),
  /** The caller's latest confirmed version. */
  acknowledged_version: z.number().int().nullable(),
  acknowledged_at: IsoDateTime.nullable(),
});
export type SafetyRules = z.infer<typeof SafetyRules>;

export const UpdateSafetyRulesRequest = z.object({
  rules: z.array(z.string().trim().min(3).max(300)).min(1).max(40),
  version: z.number().int().nonnegative(),
});
export type UpdateSafetyRulesRequest = z.infer<typeof UpdateSafetyRulesRequest>;

export const AcknowledgeSafetyRulesRequest = z.object({ version: z.number().int().nonnegative() });
export type AcknowledgeSafetyRulesRequest = z.infer<typeof AcknowledgeSafetyRulesRequest>;

/** Settings form: one rule per line. */
export const SafetyRulesForm = z.object({
  text: z
    .string()
    .refine((v) => v.split("\n").some((line) => line.trim().length >= 3), "Write at least one rule")
    .refine((v) => v.split("\n").every((line) => line.trim().length === 0 || line.trim().length >= 3), "Each rule needs at least 3 characters")
    .refine((v) => v.split("\n").every((line) => line.trim().length <= 300), "Keep each rule under 300 characters"),
});
export type SafetyRulesForm = z.infer<typeof SafetyRulesForm>;
