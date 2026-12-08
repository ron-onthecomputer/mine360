import { BUDGET_CATEGORY_LABELS, formatDateRange, formatMoney } from "@mine360/domain";
import type { CashRequest } from "@mine360/schemas";
import { Badge, cn, noteClass } from "@mine360/ui";
import { CircleAlertIcon, CircleCheckIcon, WalletIcon } from "lucide-react";

/**
 * ADD-39: what the server found against the weekly budget when the request was made. Within the
 * budget it was approved by the System; otherwise the Boss sees the budget, what was already
 * spent, what remained and how far this request goes over. Icon and words, never colour alone.
 */
export function BudgetCheckNote({ request }: { request: CashRequest }) {
  const check = request.budget_check;
  if (!request.category || !check) return null;
  const category = BUDGET_CATEGORY_LABELS[request.category];
  const period = check.starts_on && check.ends_on ? formatDateRange(check.starts_on, check.ends_on) : null;

  if (check.within) {
    return (
      <p className={cn(noteClass("success"), "flex items-start gap-2 text-sm")}>
        <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          <span className="font-semibold">Within budget</span> ({category}
          {period ? `, ${period}` : ""}) · approved by the System. Budget {check.budget ? formatMoney(check.budget) : "—"}, already spent{" "}
          {formatMoney(check.spent)}, remaining {check.remaining ? formatMoney(check.remaining) : "—"}.
        </span>
      </p>
    );
  }
  return (
    <div className={cn(noteClass("warning"), "flex items-start gap-2 text-sm")}>
      <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {check.budget ? (
        <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-4" aria-label={`${category} budget when requested`}>
          <div className="col-span-full font-semibold">
            Over budget: {category}
            {period ? `, ${period}` : ""}. The Boss decides.
          </div>
          <div>
            <dt className="text-muted-foreground">Budget</dt>
            <dd className="tabular-nums font-semibold">{formatMoney(check.budget)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Spent before</dt>
            <dd className="tabular-nums font-semibold">{formatMoney(check.spent)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Remaining</dt>
            <dd className="tabular-nums font-semibold">{check.remaining ? formatMoney(check.remaining) : "—"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Over by</dt>
            <dd className="tabular-nums font-bold">{check.overrun ? formatMoney(check.overrun) : "—"}</dd>
          </div>
        </dl>
      ) : (
        <span>
          <span className="font-semibold">No approved {category} budget</span>
          {period ? ` for ${period}` : " this week"}. The Boss decides.
        </span>
      )}
    </div>
  );
}

/** The request's budget category, as a chip. */
export function CategoryChip({ request }: { request: CashRequest }) {
  if (!request.category) return null;
  return (
    <Badge variant="outline">
      <WalletIcon aria-hidden="true" />
      {BUDGET_CATEGORY_LABELS[request.category]}
    </Badge>
  );
}
