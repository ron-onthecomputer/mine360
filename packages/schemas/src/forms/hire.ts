import { z } from "zod";
import { Currency } from "../common";
import { HireBreakdownRule, HireParty, HireRateBasis, HireStandbyRule } from "../hire";
import { decimalText } from "./wash-plant";

const amount = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, message)
    .refine((v) => Number(v) > 0, "More than 0");
const hours = (message = "Hours, 0 or more") => decimalText(message).refine((v) => v === "" || Number(v) <= 24, "At most 24 h");

/** ADD-78: a machine's hire agreement. Rules the agreement gives in words stay words. */
export const HireAgreementForm = z
  .object({
    supplier: z.string().trim().min(1, "Name the owner or supplier").max(120),
    reference: z.string().trim().min(1, "Give the agreement reference").max(80),
    document: z.string().trim().max(200).optional(),
    starts_on: z.iso.date({ error: "Choose the start date" }),
    ends_on: z.union([z.literal(""), z.iso.date()]).optional(),
    currency: Currency,
    rate: amount("The rate, e.g. 45.00"),
    rate_basis: HireRateBasis,
    rate_basis_note: z.string().trim().max(200).optional(),
    minimum_hours_per_day: hours(),
    standby_rule: HireStandbyRule,
    standby_pct: decimalText(),
    breakdown_rule: HireBreakdownRule,
    overtime_rule: z.string().trim().max(300).optional(),
    fuel_by: HireParty,
    maintenance_by: HireParty,
    opening_meter_h: decimalText(),
  })
  .superRefine((v, ctx) => {
    if (v.rate_basis === "other" && !v.rate_basis_note?.trim()) ctx.addIssue({ code: "custom", path: ["rate_basis_note"], message: "Say how the rate is applied" });
    if (v.standby_rule === "part_rate" && (v.standby_pct === "" || Number(v.standby_pct) <= 0 || Number(v.standby_pct) > 100)) {
      ctx.addIssue({ code: "custom", path: ["standby_pct"], message: "The part of the rate charged, 1–100 %" });
    }
    if (v.ends_on && v.ends_on < v.starts_on) ctx.addIssue({ code: "custom", path: ["ends_on"], message: "Cannot be before the start" });
  });
export type HireAgreementForm = z.infer<typeof HireAgreementForm>;

/** ADD-78: one day on a hired machine; a different person verifies it. */
export const HireTimeEntryForm = z
  .object({
    date: z.iso.date({ error: "Choose the day" }),
    meter_start_h: decimalText(),
    meter_end_h: decimalText(),
    working_h: hours().refine((v) => v !== "", "Enter the working hours (0 if none)"),
    standby_h: hours().refine((v) => v !== "", "Enter the standby hours (0 if none)"),
    breakdown_h: hours().refine((v) => v !== "", "Enter the breakdown hours (0 if none)"),
    note: z.string().trim().max(300).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.meter_start_h !== "" && v.meter_end_h !== "" && Number(v.meter_end_h) < Number(v.meter_start_h)) {
      ctx.addIssue({ code: "custom", path: ["meter_end_h"], message: "Cannot be less than the start reading" });
    }
    if (Number(v.working_h) + Number(v.standby_h) + Number(v.breakdown_h) > 24) ctx.addIssue({ code: "custom", path: ["breakdown_h"], message: "The day's hours add up to more than 24" });
  });
export type HireTimeEntryForm = z.infer<typeof HireTimeEntryForm>;

/** ADD-78: a supplier invoice or a payment against the agreement. */
export const HireMoneyForm = z.object({
  reference: z.string().trim().min(1, "Give the invoice or payment reference").max(80),
  date: z.iso.date({ error: "Choose the date" }),
  amount: amount("The amount, e.g. 382.50"),
});
export type HireMoneyForm = z.infer<typeof HireMoneyForm>;
