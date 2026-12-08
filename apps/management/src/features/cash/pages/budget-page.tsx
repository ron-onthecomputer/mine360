import { problemMessage, useBudgetPlans } from "@mine360/api-client";
import { usePermission, useMe } from "@mine360/auth";
import { BUDGET_CATEGORY_LABELS, BUDGET_LINE_STATE_LABELS, formatDateRange, formatHarare, formatMoney, harareToday } from "@mine360/domain";
import type { BudgetLine, BudgetLineState, BudgetPlan } from "@mine360/schemas";
import {
  Badge,
  Button,
  cn,
  EmptyState,
  ErrorState,
  PageHeader,
  panelClass,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toneClass,
} from "@mine360/ui";
import { CircleAlertIcon, CircleCheckIcon, CircleXIcon, HourglassIcon, PlusIcon, WalletIcon, type LucideIcon } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { AddLineForm, LineDecision, PlanBudgetForm } from "../components/budget-forms";
import { addDays, nextPlanStart, overBy, planTiming, type PlanTiming } from "../lib/budget";

const LINE_STATE: Record<BudgetLineState, { icon: LucideIcon; variant: ComponentProps<typeof Badge>["variant"] }> = {
  pending: { icon: HourglassIcon, variant: "warning" },
  approved: { icon: CircleCheckIcon, variant: "success" },
  rejected: { icon: CircleXIcon, variant: "destructive" },
};

const TIMING: Record<PlanTiming, string> = { current: "Running now", upcoming: "Coming up", ended: "Ended" };

function Remaining({ line }: { line: BudgetLine }) {
  if (!line.remaining) return <span className="text-muted-foreground">—</span>;
  const over = overBy(line.remaining);
  if (!over) return <span className="tabular-nums font-semibold">{formatMoney(line.remaining)}</span>;
  return (
    <span className={cn(toneClass("danger"), "inline-flex items-center gap-1 px-1 font-bold tabular-nums")}>
      <CircleAlertIcon aria-hidden="true" className="size-4" />
      Over by {formatMoney(over)}
    </span>
  );
}

function PlanCard({ plan, today }: { plan: BudgetPlan; today: string }) {
  const me = useMe();
  const canDecide = usePermission("budget.approve");
  const canPlan = usePermission("budget.plan");
  const [adding, setAdding] = useState(false);
  const timing = planTiming(plan, today);
  const period = formatDateRange(plan.starts_on, plan.ends_on);
  const headingId = `plan-${plan.id}`;
  const showActions = canDecide && plan.lines.some((l) => l.state === "pending");

  return (
    <section aria-labelledby={headingId} className={panelClass("card", "flex flex-col gap-3")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={headingId} className="text-lg font-medium">
            Budget {period}
          </h2>
          <p className="text-sm text-muted-foreground">
            Planned by {plan.created_by_name} on {formatHarare(plan.created_at, "date")}
            {plan.note ? ` · ${plan.note}` : ""}
          </p>
        </div>
        <Badge variant={timing === "current" ? "info" : "outline"}>{TIMING[timing]}</Badge>
      </div>
      <Table>
        <TableCaption className="sr-only">Budget lines for {period}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Category</TableHead>
            <TableHead className="text-right">Budget</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Spent</TableHead>
            <TableHead className="text-right">Remaining</TableHead>
            <TableHead>Decision</TableHead>
            {showActions ? <TableHead>Actions</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {plan.lines.map((line) => {
            const state = LINE_STATE[line.state];
            return (
              <TableRow key={line.id}>
                <TableCell className="font-medium">{BUDGET_CATEGORY_LABELS[line.category]}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(line.amount)}</TableCell>
                <TableCell>
                  <Badge variant={state.variant}>
                    <state.icon aria-hidden="true" />
                    {BUDGET_LINE_STATE_LABELS[line.state]}
                  </Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">{line.state === "approved" ? formatMoney(line.spent) : "—"}</TableCell>
                <TableCell className="text-right">
                  <Remaining line={line} />
                </TableCell>
                <TableCell className="text-sm whitespace-normal">
                  {line.decided_by_name && line.decided_at ? (
                    <>
                      {line.decided_by_name}, {formatHarare(line.decided_at)}
                      {line.decision_note ? ` — "${line.decision_note}"` : ""}
                    </>
                  ) : (
                    <span className="text-muted-foreground">Proposed by {line.proposed_by_name}</span>
                  )}
                </TableCell>
                {showActions ? (
                  <TableCell>
                    {line.state !== "pending" ? null : me?.name === line.proposed_by_name ? (
                      <span className="text-sm text-muted-foreground">You proposed it: someone else decides.</span>
                    ) : (
                      <LineDecision plan={plan} line={line} />
                    )}
                  </TableCell>
                ) : null}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {canPlan && timing !== "ended" ? (
        adding ? (
          <AddLineForm plan={plan} onDone={() => setAdding(false)} />
        ) : (
          <Button type="button" variant="outline" className="self-start" onClick={() => setAdding(true)}>
            <PlusIcon aria-hidden="true" />
            Add a line
          </Button>
        )
      ) : null}
    </section>
  );
}

/**
 * Cash › Weekly budget (ADD-38, ADD-39): the Site manager plans each week's cash by category and
 * the Boss approves or rejects each line. Cash within an approved line is approved at once; over it,
 * the Boss decides. Spent and remaining come from the server.
 */
export function BudgetPage() {
  const today = harareToday();
  const plans = useBudgetPlans({ from: addDays(today, -28), limit: 50 });
  const canPlan = usePermission("budget.plan");
  const [planning, setPlanning] = useState(false);
  const items = plans.data?.items ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Weekly budget"
        description="Planned by the Site manager, approved line by line by the Boss. Cash within an approved line is approved at once; over it, the Boss decides."
        actions={
          canPlan && !planning ? (
            <Button type="button" onClick={() => setPlanning(true)}>
              <PlusIcon aria-hidden="true" />
              Plan a budget
            </Button>
          ) : null
        }
      />
      {planning ? <PlanBudgetForm startsOn={nextPlanStart(items, today)} onDone={() => setPlanning(false)} /> : null}
      {plans.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading budget plans" />
      ) : plans.error ? (
        <ErrorState title={problemMessage(plans.error).title} message={problemMessage(plans.error).detail} onRetry={() => void plans.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={WalletIcon}
          title="No budget planned"
          description="Without an approved budget line, every cash request waits for the Boss."
        />
      ) : (
        items.map((plan) => <PlanCard key={plan.id} plan={plan} today={today} />)
      )}
    </div>
  );
}
