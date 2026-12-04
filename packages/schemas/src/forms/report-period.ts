import { z } from "zod";
import { IsoDate } from "../common";

/** Longest period one export may cover (days). */
export const MAX_REPORT_DAYS = 366;

/**
 * A report period in whole Harare days, both ends included ("1 Nov to 7 Nov"). It becomes
 * from = first day 00:00 and to = the day after the last 00:00 (end excluded) on the request.
 */
export const ReportPeriodForm = z
  .object({
    from: IsoDate.or(z.literal("")).refine((v) => v !== "", "Choose the first day"),
    to: IsoDate.or(z.literal("")).refine((v) => v !== "", "Choose the last day"),
    /** Today (Harare), so the period cannot end in the future. */
    max: IsoDate.optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.from || !v.to) return;
    if (v.to < v.from) ctx.addIssue({ code: "custom", path: ["to"], message: "Must be on or after the first day" });
    if (v.max && v.to > v.max) ctx.addIssue({ code: "custom", path: ["to"], message: "Cannot be in the future" });
    const days = (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000 + 1;
    if (days > MAX_REPORT_DAYS) ctx.addIssue({ code: "custom", path: ["from"], message: `At most ${MAX_REPORT_DAYS} days in one export` });
  });
export type ReportPeriodForm = z.infer<typeof ReportPeriodForm>;
