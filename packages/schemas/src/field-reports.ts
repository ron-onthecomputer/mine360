import { z } from "zod";
import { Id, IsoDateTime, Latitude, Longitude, PageParams } from "./common";

/**
 * Field reports that may be queued offline (INV-22). `client_id` is generated on the device
 * (uuid v7) so a resend never creates a second report.
 */

// CONTRACT-PROPOSAL (CQ-36): problem reports carry a kind so breakdowns, unsafe conditions and the
// employee Safety stop (SCP-13) can be told apart. Absent = "problem".
export const PROBLEM_KINDS = ["problem", "breakdown", "unsafe_condition", "safety_stop"] as const;
export const ProblemKind = z.enum(PROBLEM_KINDS);
export type ProblemKind = z.infer<typeof ProblemKind>;

/** POST /problem-reports */
export const CreateProblemReportRequest = z.object({
  client_id: Id,
  kind: ProblemKind.optional(),
  // CONTRACT-PROPOSAL (CQ-36): the machine the problem is about, when there is one.
  equipment_id: Id.optional(),
  description: z.string().trim().min(1),
  // CONTRACT-PROPOSAL: photo encoding not given; proposed a data URL (image/jpeg, ≤ 1 MB).
  photo: z.string().optional(),
  lat: Latitude.optional(),
  lon: Longitude.optional(),
  occurred_at: IsoDateTime,
});
export type CreateProblemReportRequest = z.infer<typeof CreateProblemReportRequest>;

/** POST /delay-notes */
export const CreateDelayNoteRequest = z.object({
  client_id: Id,
  deployment_id: Id,
  reason: z.string().trim().min(1),
  occurred_at: IsoDateTime,
});
export type CreateDelayNoteRequest = z.infer<typeof CreateDelayNoteRequest>;

// CONTRACT-PROPOSAL: responses for POST /problem-reports and /delay-notes are not given.
// Proposed acknowledgement; the outbox marks "Sent ✓" only after this 2xx response (INV-22).
export const FieldReportReceipt = z.object({
  id: Id,
  client_id: Id,
  received_at: IsoDateTime,
});
export type FieldReportReceipt = z.infer<typeof FieldReportReceipt>;

/**
 * ADD-77: a breakdown, delay or stoppage's recorded cause, what it affected (machine, place or
 * process), who owns the fix, the corrective action and when it should be resolved.
 */
export const ProblemLoss = z.object({
  cause: z.string(),
  affected: z.string(),
  owner: z.object({ id: Id, name: z.string() }),
  corrective_action: z.string(),
  expected_resolution_at: IsoDateTime,
  recorded_by_name: z.string(),
  recorded_at: IsoDateTime,
});
export type ProblemLoss = z.infer<typeof ProblemLoss>;

// CONTRACT-PROPOSAL (CQ-36): GET /problem-reports?section_id=&status= so supervisors and the PM see
// what was reported.
export const ProblemReport = z.object({
  id: Id,
  client_id: Id,
  kind: ProblemKind,
  description: z.string(),
  reported_by_name: z.string(),
  section_id: Id.nullish(),
  equipment_code: z.string().nullish(),
  occurred_at: IsoDateTime,
  received_at: IsoDateTime,
  lat: Latitude.nullish(),
  lon: Longitude.nullish(),
  has_photo: z.boolean(),
  // CONTRACT-PROPOSAL (CQ-48): the photo behind a signed, expiring link (ADD-05).
  photo_url: z.string().nullish(),
  status: z.enum(["open", "resolved"]),
  // CONTRACT-PROPOSAL (CQ-49): "Seen — on my way" (ADD-14); the reporter is told.
  acknowledged_by_name: z.string().nullish(),
  acknowledged_at: IsoDateTime.nullish(),
  // CONTRACT-PROPOSAL (CQ-41): who resolved it, when and how.
  resolved_by_name: z.string().nullish(),
  resolved_at: IsoDateTime.nullish(),
  resolution_note: z.string().nullish(),
  // CONTRACT-PROPOSAL (CQ-75): ADD-77 the recorded cause, owner and fix (never guessed); null until recorded.
  loss: ProblemLoss.nullish(),
  /** ADD-77: minutes from occurred_at to resolved_at; null while open. */
  duration_min: z.number().int().nonnegative().nullish(),
});
export type ProblemReport = z.infer<typeof ProblemReport>;

// CONTRACT-PROPOSAL (CQ-75): POST /problem-reports/{id}/loss (problem.resolve). Recording again replaces it.
export const RecordProblemLossRequest = z.object({
  cause: z.string().trim().min(1).max(300),
  affected: z.string().trim().min(1).max(200),
  owner_id: Id,
  corrective_action: z.string().trim().min(1).max(500),
  expected_resolution_at: IsoDateTime,
});
export type RecordProblemLossRequest = z.infer<typeof RecordProblemLossRequest>;

export const ProblemReportListParams = PageParams.extend({
  section_id: Id.optional(),
  status: z.enum(["open", "resolved"]).optional(),
});
export type ProblemReportListParams = z.infer<typeof ProblemReportListParams>;

// CONTRACT-PROPOSAL (CQ-48): GET /delay-notes?deployment_id=&section_id= (ADD-04).
export const DelayNote = z.object({
  id: Id,
  deployment_id: Id,
  equipment_code: z.string(),
  section_id: Id,
  reason: z.string(),
  reported_by_name: z.string(),
  occurred_at: IsoDateTime,
  received_at: IsoDateTime,
  /** Reached the server much later than it happened (INV-24). */
  late: z.boolean(),
});
export type DelayNote = z.infer<typeof DelayNote>;

export const DelayNoteListParams = PageParams.extend({ deployment_id: Id.optional(), section_id: Id.optional() });
export type DelayNoteListParams = z.infer<typeof DelayNoteListParams>;

// CONTRACT-PROPOSAL (CQ-41): POST /problem-reports/{id}/resolve {note} → ProblemReport (problem.resolve).
export const ResolveProblemReportRequest = z.object({ note: z.string().trim().min(1) });
export type ResolveProblemReportRequest = z.infer<typeof ResolveProblemReportRequest>;
