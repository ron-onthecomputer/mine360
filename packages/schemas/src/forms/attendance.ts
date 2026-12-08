import { z } from "zod";
import { ClockKind, UpdateAttendanceRequest } from "../attendance";
import { checkOrder, LocalDateTime, OrderContext } from "./shared";

/** Supervisor's attendance mark. A reason is required for anything but present. */
export const AttendanceMarkForm = UpdateAttendanceRequest.extend({
  reason: z.string().trim().max(500, "Keep the reason under 500 characters").optional(),
}).superRefine((value, ctx) => {
  if (value.status !== "present" && !value.reason?.trim()) {
    ctx.addIssue({ code: "custom", path: ["reason"], message: "Give a reason for absent, late or leave" });
  }
});
export type AttendanceMarkForm = z.infer<typeof AttendanceMarkForm>;

/**
 * ADD-40: a Site manager clocks a worker in or out. The time defaults to now and may be set back to
 * when the worker actually arrived or left; never before their previous clock event (INV-07). The
 * server stays the authority: its SEQUENCE_VIOLATION / VALIDATION_ERROR map back to `occurred_at`.
 */
export const ManagerClockForm = OrderContext.extend({
  kind: ClockKind,
  occurred_at: LocalDateTime,
  /** Local "now" when the form opened: the time cannot be later (5 min allowed for clock drift). */
  not_after: LocalDateTime.optional(),
}).superRefine((value, ctx) => {
  checkOrder(value, "occurred_at", value.occurred_at, ctx);
  if (value.not_after && value.occurred_at > value.not_after) {
    ctx.addIssue({ code: "custom", path: ["occurred_at"], message: "Cannot be in the future" });
  }
});
export type ManagerClockForm = z.infer<typeof ManagerClockForm>;
