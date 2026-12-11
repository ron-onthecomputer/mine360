import { z } from "zod";
import { Currency, Id, IsoDate, IsoDateTime, Money, PageParams } from "./common";

/* ------------------------------------------------------------------------------------------ */
/* Weekly budget plan (ADD-38) and cash against the budget (ADD-39), addons-4.md Phase 3       */
/* ------------------------------------------------------------------------------------------ */

// CONTRACT-PROPOSAL (CQ-83): additions.md §L "salaries" is paid by pay runs, never by a cash request.
export const BUDGET_CATEGORIES = ["fuel", "food", "parts", "ppe", "transport", "other", "salaries"] as const;
/** The categories a cash request may use (salaries are paid by pay runs). */
export const CASH_CATEGORIES = ["fuel", "food", "parts", "ppe", "transport", "other"] as const;
export const BudgetCategory = z.enum(BUDGET_CATEGORIES);
export type BudgetCategory = z.infer<typeof BudgetCategory>;

export const BUDGET_LINE_STATES = ["pending", "approved", "rejected"] as const;
export const BudgetLineState = z.enum(BUDGET_LINE_STATES);
export type BudgetLineState = z.infer<typeof BudgetLineState>;

/** The longest plan: a week is the norm, a fortnight or a month is allowed. */
export const BUDGET_MAX_DAYS = 31;

/**
 * One category of a plan. Only an approved line is budget. `spent` is the approved cash counted
 * against it (auto-approved within budget, or approved by the Boss over it); `remaining` is
 * amount − spent for an approved line (negative = overspent), null otherwise.
 */
// CONTRACT-PROPOSAL (CQ-67): see CONTRACT_QUESTIONS.md.
export const BudgetLine = z.object({
  id: Id,
  category: BudgetCategory,
  amount: Money,
  state: BudgetLineState,
  proposed_by_name: z.string(),
  proposed_at: IsoDateTime,
  decided_by_name: z.string().nullish(),
  decided_at: IsoDateTime.nullish(),
  decision_note: z.string().nullish(),
  spent: Money,
  remaining: Money.nullable(),
});
export type BudgetLine = z.infer<typeof BudgetLine>;

/** A Site manager's plan for a date range (inclusive), one line per category (ADD-38). */
// CONTRACT-PROPOSAL (CQ-67)
export const BudgetPlan = z.object({
  id: Id,
  starts_on: IsoDate,
  ends_on: IsoDate,
  currency: Currency,
  note: z.string().nullish(),
  created_by_name: z.string(),
  created_at: IsoDateTime,
  /** Every line ever proposed, newest decision last; a rejected line can be proposed again. */
  lines: z.array(BudgetLine),
});
export type BudgetPlan = z.infer<typeof BudgetPlan>;

export const BudgetLineInput = z.object({ category: BudgetCategory, amount: Money });
export type BudgetLineInput = z.infer<typeof BudgetLineInput>;

/** POST /budget-plans (budget.plan). Dates may not overlap another plan in the same currency. */
// CONTRACT-PROPOSAL (CQ-67)
export const CreateBudgetPlanRequest = z.object({
  starts_on: IsoDate,
  ends_on: IsoDate,
  currency: Currency,
  note: z.string().optional(),
  lines: z.array(BudgetLineInput).min(1),
});
export type CreateBudgetPlanRequest = z.infer<typeof CreateBudgetPlanRequest>;

/** POST /budget-plans/{id}/lines (budget.plan): a category not in the plan yet, or proposed again after a rejection. */
// CONTRACT-PROPOSAL (CQ-67)
export const AddBudgetLineRequest = BudgetLineInput;
export type AddBudgetLineRequest = z.infer<typeof AddBudgetLineRequest>;

/** POST /budget-plans/{id}/lines/{line_id}/decision (budget.approve, the Boss). A rejection needs a note. */
// CONTRACT-PROPOSAL (CQ-67)
export const BudgetLineDecisionRequest = z.object({
  decision: z.enum(["approved", "rejected"]),
  note: z.string().optional(),
});
export type BudgetLineDecisionRequest = z.infer<typeof BudgetLineDecisionRequest>;

/** GET /budget-plans?from=&to= : plans that overlap the period, newest first. */
export const BudgetPlanListParams = PageParams.extend({ from: IsoDate.optional(), to: IsoDate.optional() });
export type BudgetPlanListParams = z.infer<typeof BudgetPlanListParams>;

/**
 * ADD-39: what the server found when the cash request was made, kept with the request. `within`
 * true = approved automatically by the System; false = waits for the Boss, who sees the budget,
 * what was spent, what remains and the overrun. No approved line (`budget` null) always waits.
 */
// CONTRACT-PROPOSAL (CQ-67)
export const CashBudgetCheck = z.object({
  category: BudgetCategory,
  plan_id: Id.nullable(),
  line_id: Id.nullable(),
  starts_on: IsoDate.nullable(),
  ends_on: IsoDate.nullable(),
  budget: Money.nullable(),
  /** Approved before this request. */
  spent: Money,
  remaining: Money.nullable(),
  within: z.boolean(),
  /** How far this request goes over the remaining budget (the whole amount when there is no budget). */
  overrun: Money.nullable(),
});
export type CashBudgetCheck = z.infer<typeof CashBudgetCheck>;
