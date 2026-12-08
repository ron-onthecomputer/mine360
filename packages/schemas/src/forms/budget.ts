import { z } from "zod";
import { BUDGET_CATEGORIES, BUDGET_MAX_DAYS, BudgetCategory } from "../budget";
import { Currency } from "../common";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d+(\.\d{1,2})?$/;
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** An optional amount: empty = no line for that category. */
const optionalAmount = z
  .string()
  .trim()
  .refine((v) => v === "" || AMOUNT.test(v), "Enter the amount, e.g. 2000.00")
  .refine((v) => v === "" || Number(v) > 0, "More than 0");

/**
 * ADD-38: the Site manager's weekly plan. One amount per category (empty = none); at least one.
 * The server is the authority on overlaps with another plan.
 */
export const BudgetPlanForm = z
  .object({
    starts_on: z.string().regex(DATE, "Choose the first day"),
    ends_on: z.string().regex(DATE, "Choose the last day"),
    currency: Currency,
    note: z.string().trim().max(500, "Keep it under 500 characters").optional(),
    amounts: z.object(Object.fromEntries(BUDGET_CATEGORIES.map((c) => [c, optionalAmount])) as Record<BudgetCategory, typeof optionalAmount>),
  })
  .superRefine((value, ctx) => {
    if (DATE.test(value.starts_on) && DATE.test(value.ends_on)) {
      const days = dayNumber(value.ends_on) - dayNumber(value.starts_on) + 1;
      if (days < 1) ctx.addIssue({ code: "custom", path: ["ends_on"], message: "Cannot be before the first day" });
      else if (days > BUDGET_MAX_DAYS) ctx.addIssue({ code: "custom", path: ["ends_on"], message: `At most ${BUDGET_MAX_DAYS} days` });
    }
    if (BUDGET_CATEGORIES.every((c) => value.amounts[c] === "")) {
      ctx.addIssue({ code: "custom", path: ["amounts", "fuel"], message: "Give at least one category an amount" });
    }
  });
export type BudgetPlanForm = z.infer<typeof BudgetPlanForm>;

/** ADD-38: one more line, or a line proposed again after the Boss rejected it. */
export const BudgetLineForm = z.object({
  category: BudgetCategory,
  amount: z
    .string()
    .trim()
    .regex(AMOUNT, "Enter the amount, e.g. 300.00")
    .refine((v) => Number(v) > 0, "More than 0"),
});
export type BudgetLineForm = z.infer<typeof BudgetLineForm>;

/** The Boss decides a line; turning it down needs a reason (as INV-21 history: who, when, why). */
export const BudgetDecisionForm = z
  .object({ decision: z.enum(["approved", "rejected"]), note: z.string().trim().max(500, "Keep it under 500 characters").optional() })
  .superRefine((value, ctx) => {
    if (value.decision === "rejected" && !value.note?.trim()) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "Say why the line is rejected" });
    }
  });
export type BudgetDecisionForm = z.infer<typeof BudgetDecisionForm>;
