import { z } from "zod";
import { Id, IsoDateTime, PageParams } from "./common";

export const CAMERA_HEALTH = ["ok", "stale", "offline", "uncalibrated"] as const;
export const CameraHealth = z.enum(CAMERA_HEALTH);
export type CameraHealth = z.infer<typeof CameraHealth>;

export const Camera = z.object({
  id: Id,
  name: z.string(),
  purpose: z.enum(["base_exit", "scoop_count"]),
  assigned_equipment_code: z.string().nullish(),
  health: CameraHealth,
  last_frame_at: IsoDateTime.nullish(),
  /** True for the MVP's simulated feed: the UI must label it (INV-25). */
  simulated: z.boolean(),
});
export type Camera = z.infer<typeof Camera>;

export const CV_OBSERVATION_STATUSES = ["accepted", "needs_review", "rejected"] as const;
export const CvObservationStatus = z.enum(CV_OBSERVATION_STATUSES);
export type CvObservationStatus = z.infer<typeof CvObservationStatus>;

export const CvObservation = z.object({
  id: Id,
  camera_id: Id,
  kind: z.enum(["departure", "return", "scoop_cycle", "unknown_motion"]),
  observed_at: IsoDateTime,
  equipment_code: z.string().nullish(),
  confidence: z.number().min(0).max(1),
  status: CvObservationStatus,
  cycle_duration_s: z.number().nonnegative().nullish(),
  late: z.boolean(),
  simulated: z.boolean(),
});
export type CvObservation = z.infer<typeof CvObservation>;

/** GET /cv/observations?status= */
export const CvObservationListParams = PageParams.extend({
  status: CvObservationStatus.optional(),
  // CONTRACT-PROPOSAL (CQ-38): only scoop cycles slower than the machine's normal cycle.
  slow: z.boolean().optional(),
});
export type CvObservationListParams = z.infer<typeof CvObservationListParams>;

// CONTRACT-PROPOSAL: the decision values for POST /cv/observations/{id}/review are not listed.
// Proposed: the resulting observation status ("accepted" | "rejected"); response = CvObservation.
export const ReviewObservationRequest = z.object({
  decision: z.enum(["accepted", "rejected"]),
  equipment_id: Id.optional(),
});
export type ReviewObservationRequest = z.infer<typeof ReviewObservationRequest>;
