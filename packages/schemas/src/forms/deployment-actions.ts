import { z } from "zod";
import {
  CancelDeploymentRequest,
  DepartDeploymentRequest,
  EndPauseRequest,
  FuelAddedRequest,
  OccurredAtRequest,
  StartPauseRequest,
} from "../deployments";
import { MeasurementStatus } from "../enums";
import { checkOrder, formNumber, LocalDateTime, OrderContext } from "./shared";

/** Depart (manual fallback when the camera/GPS did not record it). */
export const DepartForm = DepartDeploymentRequest.extend({
  occurred_at: LocalDateTime,
  note: z.string().trim().max(300).optional(),
})
  .extend(OrderContext.shape)
  .superRefine((v, ctx) => checkOrder(v, "occurred_at", v.occurred_at, ctx));
export type DepartForm = z.infer<typeof DepartForm>;

/** Start work, and Return: one time, not before the previous step (INV-07). */
export const OccurredAtForm = OccurredAtRequest.extend({ occurred_at: LocalDateTime })
  .extend(OrderContext.shape)
  .superRefine((v, ctx) => checkOrder(v, "occurred_at", v.occurred_at, ctx));
export type OccurredAtForm = z.infer<typeof OccurredAtForm>;

/** Pause: a reason and "Is the engine still running?" are both required (INV-12). */
export const PauseForm = StartPauseRequest.omit({ engine_running: true })
  .extend({
    reason: z.string().trim().min(1, "Give the reason for the pause"),
    engine_running: z.enum(["yes", "no"], { error: "Say whether the engine is still running" }),
    started_at: LocalDateTime,
  })
  .extend(OrderContext.shape)
  .superRefine((v, ctx) => checkOrder(v, "started_at", v.started_at, ctx));
export type PauseForm = z.infer<typeof PauseForm>;

/** Resume (end the open pause). */
export const ResumeForm = EndPauseRequest.extend({ ended_at: LocalDateTime })
  .extend(OrderContext.shape)
  .superRefine((v, ctx) => checkOrder(v, "ended_at", v.ended_at, ctx));
export type ResumeForm = z.infer<typeof ResumeForm>;

/** Fuel added in the field (INV-18: a field note; official issues come from the store). */
export const FuelAddedForm = FuelAddedRequest.extend({
  litres: formNumber("Enter the litres added").pipe(z.number().positive("More than 0 L").max(2000, "Check the litres")),
  occurred_at: LocalDateTime,
  note: z.string().trim().min(1, "Say where the fuel came from (e.g. bowser, issue slip)"),
})
  .extend(OrderContext.shape)
  .superRefine((v, ctx) => checkOrder(v, "occurred_at", v.occurred_at, ctx));
export type FuelAddedForm = z.infer<typeof FuelAddedForm>;

/**
 * Finish: either a measured quantity with unit and method, or a status with the reason there is
 * no measurement (INV-10). Never 0 instead of a reason.
 */
export const FinishForm = z
  .object({
    occurred_at: LocalDateTime,
    status: MeasurementStatus,
    quantity: z.number().optional(),
    unit: z.enum(["t", "m3"]).optional(),
    method: z.string().trim().optional(),
    reason_if_missing: z.string().trim().optional(),
  })
  .extend(OrderContext.shape)
  .superRefine((v, ctx) => {
    checkOrder(v, "occurred_at", v.occurred_at, ctx);
    if (v.status === "measured") {
      if (v.quantity === undefined || !Number.isFinite(v.quantity)) {
        ctx.addIssue({ code: "custom", path: ["quantity"], message: "Enter the measured quantity" });
      } else if (v.quantity < 0) {
        ctx.addIssue({ code: "custom", path: ["quantity"], message: "Cannot be negative" });
      }
      if (!v.unit) ctx.addIssue({ code: "custom", path: ["unit"], message: "Choose a unit" });
      if (!v.method) ctx.addIssue({ code: "custom", path: ["method"], message: "Say how it was measured" });
    } else if (!v.reason_if_missing) {
      ctx.addIssue({ code: "custom", path: ["reason_if_missing"], message: "Explain why there is no measurement" });
    }
  });
export type FinishForm = z.infer<typeof FinishForm>;

/** Cancel an undeparted release: reason required (INV-08). */
export const CancelForm = CancelDeploymentRequest.extend({
  reason: z.string().trim().min(1, "Give the reason for cancelling"),
});
export type CancelForm = z.infer<typeof CancelForm>;
