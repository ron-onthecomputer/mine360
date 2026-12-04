import { z } from "zod";
import { ReviewObservationRequest } from "../cameras";

/**
 * Review of one camera observation: accept, reject, or attribute it to a machine first.
 * Accepting a departure, return or scoop cycle needs the machine (the server refuses it
 * otherwise and its error is mapped back to `equipment_id`). An accepted gate observation becomes
 * a camera-sourced time beside the other sources (INV-02).
 */
export const CameraReviewForm = ReviewObservationRequest.extend({
  /** "" = keep the machine the camera matched (or none). */
  equipment_id: z.string(),
  /** True when the observation has no machine yet and is not "unknown motion". */
  needs_machine: z.boolean(),
}).superRefine((v, ctx) => {
  if (v.decision === "accepted" && v.needs_machine && !v.equipment_id) {
    ctx.addIssue({ code: "custom", path: ["equipment_id"], message: "Choose the machine before accepting" });
  }
});
export type CameraReviewForm = z.input<typeof CameraReviewForm>;
export type CameraReviewFormValues = z.output<typeof CameraReviewForm>;
