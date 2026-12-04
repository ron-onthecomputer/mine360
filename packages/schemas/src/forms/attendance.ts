import { z } from "zod";
import { UpdateAttendanceRequest } from "../attendance";

/** Supervisor's attendance mark. A reason is required for anything but present. */
export const AttendanceMarkForm = UpdateAttendanceRequest.extend({
  reason: z.string().trim().max(500, "Keep the reason under 500 characters").optional(),
}).superRefine((value, ctx) => {
  if (value.status !== "present" && !value.reason?.trim()) {
    ctx.addIssue({ code: "custom", path: ["reason"], message: "Give a reason for absent, late or leave" });
  }
});
export type AttendanceMarkForm = z.infer<typeof AttendanceMarkForm>;
