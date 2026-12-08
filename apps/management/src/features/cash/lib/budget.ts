import type { BudgetPlan, Money } from "@mine360/schemas";
import { addDays } from "../../shared/lib/dates";

/** "-40.00" → 40.00: an overspent line is shown as "over by", never as a negative remaining. */
export function overBy(remaining: Money): Money | null {
  return remaining.amount.startsWith("-") ? { ...remaining, amount: remaining.amount.slice(1) } : null;
}

export { addDays };

/** Where a new plan starts by default: the day after the last plan still running, else today. */
export function nextPlanStart(plans: readonly BudgetPlan[], today: string): string {
  const latest = plans.reduce<string | null>((max, p) => (max === null || p.ends_on > max ? p.ends_on : max), null);
  return latest !== null && latest >= today ? addDays(latest, 1) : today;
}

export type PlanTiming = "current" | "upcoming" | "ended";

export function planTiming(plan: BudgetPlan, today: string): PlanTiming {
  if (plan.ends_on < today) return "ended";
  return plan.starts_on > today ? "upcoming" : "current";
}
