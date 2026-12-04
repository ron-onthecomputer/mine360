import { z } from "zod";
import { IsoDate } from "../common";
import { CreateShiftRequest, ShiftKind } from "../shifts";

/**
 * Planning a shift (section supervisor, ADD-15): date, day or night, own sections, notes. The
 * server answers "Already planned" on `date` when the supervisor's sections are already in it.
 */
export const ShiftPlanForm = CreateShiftRequest.extend({
  date: IsoDate.or(z.literal("")).refine((v) => v !== "", "Choose the date"),
  kind: ShiftKind,
  section_ids: z.array(z.string()).min(1, "Choose at least one section"),
  notes: z.string().trim().max(500, "At most 500 characters"),
  /** #40: planned start and finish ("HH:mm", Harare). A finish earlier than the start is the next day. */
  start_time: z.string().regex(/^\d{2}:\d{2}$/, "Enter the start time"),
  finish_time: z.string().regex(/^\d{2}:\d{2}$/, "Enter the finish time"),
  /** Today in Harare: a day that has passed cannot be planned. */
  min_date: IsoDate.optional(),
}).superRefine((v, ctx) => {
  if (v.start_time && v.start_time === v.finish_time) {
    ctx.addIssue({ code: "custom", path: ["finish_time"], message: "Finish must differ from the start" });
  }
  if (v.min_date && v.date && v.date < v.min_date) {
    ctx.addIssue({ code: "custom", path: ["date"], message: "Cannot plan a day that has passed" });
  }
});
export type ShiftPlanForm = z.input<typeof ShiftPlanForm>;
export type ShiftPlanFormValues = z.output<typeof ShiftPlanForm>;

const target = z
  .string()
  .trim()
  .regex(/^(\d+(\.\d+)?)?$/, "Enter tonnes, e.g. 600")
  .refine((v) => v === "" || Number(v) <= 100_000, "Check the target");

/** Targets for one shift (Project Manager, ADD-17). Empty means "no target". */
export const ShiftTargetsForm = z.object({
  target_t: target,
  sections: z.record(z.string(), target),
});
export type ShiftTargetsForm = z.infer<typeof ShiftTargetsForm>;
