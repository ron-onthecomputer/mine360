import { zodResolver } from "@hookform/resolvers/zod";
import {
  problemMessage,
  useActionSubmit,
  useBudgetPlans,
  useCashRequestActionMutation,
  useCashRequests,
  useDecideBudgetLineMutation,
  useDecideFuelRequestMutation,
  useFuelRequests,
} from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import {
  BUDGET_CATEGORY_LABELS,
  formatDateRange,
  formatHarare,
  formatMoney,
} from "@mine360/domain";
import {
  BossDecisionForm,
  type BudgetLine,
  type BudgetPlan,
  type CashRequest,
  type FuelRequest,
} from "@mine360/schemas";
import {
  ActionDialog,
  cn,
  EmptyState,
  ErrorState,
  FormRow,
  NeedsConnectionButton,
  PageHeader,
  SectionCard,
  Skeleton,
  Textarea,
  fieldAria,
  panelClass,
  toast,
} from "@mine360/ui";
import {
  BanknoteIcon,
  CheckIcon,
  FuelIcon,
  ReceiptIcon,
  ThumbsUpIcon,
  XIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";

type Decision = BossDecisionForm["decision"];

interface DecideProps {
  /** "the Fuel line", "Diesel from the Bindura depot"… */
  subject: string;
  send: (
    decision: Decision,
    note: string | undefined,
    idempotencyKey: string,
  ) => Promise<unknown>;
  /** Shown in the toast once saved. */
  done: (decision: Decision) => string;
}

/**
 * Approve (an optional note) or reject (a reason) one item. Needs the server (INV-23): "Needs
 * connection" offline, "Not saved" with Retry on failure, the same Idempotency-Key on Retry (INV-09).
 */
function Decide({ subject, send, done }: DecideProps) {
  const [decision, setDecision] = useState<Decision | null>(null);
  const form = useForm<BossDecisionForm>({
    resolver: zodResolver(BossDecisionForm),
    defaultValues: { decision: "approve", note: "" },
  });
  const action = useActionSubmit({ setError: form.setError, fields: ["note"] });
  const { errors, isSubmitting } = form.formState;
  const id = `decide-${subject.replace(/\W+/g, "-")}`;

  const open = (next: Decision) => {
    form.reset({ decision: next, note: "" });
    action.reset();
    setDecision(next);
  };
  const onSubmit = form.handleSubmit(async (v) => {
    const note = v.note.trim() || undefined;
    const saved = await action.run(
      { subject, decision: v.decision, note },
      (key) => send(v.decision, note, key),
    );
    if (saved !== undefined) {
      toast.success(done(v.decision));
      setDecision(null);
    }
  });

  return (
    <div className="flex flex-wrap gap-2">
      <NeedsConnectionButton type="button" onClick={() => open("approve")}>
        <CheckIcon aria-hidden="true" />
        <span aria-hidden="true">Approve</span>
        <span className="sr-only">{`Approve ${subject}`}</span>
      </NeedsConnectionButton>
      <NeedsConnectionButton
        type="button"
        variant="outline"
        onClick={() => open("reject")}
      >
        <XIcon aria-hidden="true" />
        <span aria-hidden="true">Reject</span>
        <span className="sr-only">{`Reject ${subject}`}</span>
      </NeedsConnectionButton>
      <ActionDialog
        open={decision !== null}
        onOpenChange={(next) => (next ? undefined : setDecision(null))}
        title={
          decision === "reject" ? `Reject ${subject}` : `Approve ${subject}`
        }
        description={
          decision === "reject"
            ? "Say why: the Site manager sees your reason."
            : "You may add a note for the Site manager."
        }
        submitLabel={decision === "reject" ? "Reject" : "Approve"}
        destructive={decision === "reject"}
        onSubmit={onSubmit}
        isSubmitting={isSubmitting}
        state={action.state}
        failure={action.failure}
      >
        <FormRow
          id={id}
          label={
            decision === "reject" ? "Why is it rejected?" : "Note (optional)"
          }
          error={errors.note?.message}
        >
          <Textarea
            rows={3}
            {...fieldAria(id, errors.note?.message, decision === "reject")}
            {...form.register("note")}
          />
        </FormRow>
      </ActionDialog>
    </div>
  );
}

function Item({
  title,
  meta,
  children,
  action,
}: {
  title: string;
  meta: ReactNode;
  children?: ReactNode;
  action: ReactNode;
}) {
  return (
    <li
      className={panelClass(
        "well",
        cn(BOX, "flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"),
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{meta}</p>
        {children}
      </div>
      <div className="shrink-0">{action}</div>
    </li>
  );
}

/** The Decisions page's boxes: square corners, the usual edge. */
const BOX = "rounded-none";

function Loading({
  query,
  empty,
  children,
}: {
  query: {
    isPending: boolean;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
  };
  empty: boolean;
  children: ReactNode;
}) {
  if (query.isPending)
    return <Skeleton className="h-24 w-full" aria-label="Loading" />;
  if (query.isError)
    return (
      <ErrorState
        message={problemMessage(query.error).detail}
        onRetry={() => void query.refetch()}
      />
    );
  if (empty)
    return (
      <p className="text-sm text-muted-foreground">
        Nothing waits for you here.
      </p>
    );
  return <>{children}</>;
}

/** ADD-38: budget lines proposed by a Site manager. */
function BudgetLines() {
  const plans = useBudgetPlans({ limit: 50 });
  const decide = useDecideBudgetLineMutation();
  const pending: { plan: BudgetPlan; line: BudgetLine }[] = (
    plans.data?.items ?? []
  ).flatMap((plan) =>
    plan.lines
      .filter((l) => l.state === "pending")
      .map((line) => ({ plan, line })),
  );
  return (
    <SectionCard
      className={BOX}
      title={`Budget lines (${pending.length})`}
      icon={ReceiptIcon}
      description="Each line is a week's money for one category. Cash within an approved line is approved at once by the System."
    >
      <Loading query={plans} empty={pending.length === 0}>
        <ul className="flex flex-col gap-2">
          {pending.map(({ plan, line }) => {
            const subject = `the ${BUDGET_CATEGORY_LABELS[line.category]} line`;
            return (
              <Item
                key={line.id}
                title={`${BUDGET_CATEGORY_LABELS[line.category]}: ${formatMoney(line.amount)}`}
                meta={`${formatDateRange(plan.starts_on, plan.ends_on)} · proposed by ${line.proposed_by_name}, ${formatHarare(line.proposed_at)}`}
                action={
                  <Decide
                    subject={subject}
                    send={(decision, note, idempotencyKey) =>
                      decide.mutateAsync({
                        planId: plan.id,
                        lineId: line.id,
                        body: {
                          decision:
                            decision === "approve" ? "approved" : "rejected",
                          note,
                        },
                        idempotencyKey,
                      })
                    }
                    done={(d) =>
                      `${BUDGET_CATEGORY_LABELS[line.category]} line ${d === "approve" ? "approved" : "rejected"}`
                    }
                  />
                }
              />
            );
          })}
        </ul>
      </Loading>
    </SectionCard>
  );
}

/** ADD-39: why a request waits for the Boss: over its budget line, or no approved line at all. */
function budgetText(request: CashRequest): string {
  const check = request.budget_check;
  if (!check) return "No budget check recorded";
  if (!check.budget)
    return `No approved ${request.category ? BUDGET_CATEGORY_LABELS[request.category] : ""} budget for the week`.replace(
      "  ",
      " ",
    );
  return `Budget ${formatMoney(check.budget)} · spent ${formatMoney(check.spent)} · remaining ${check.remaining ? formatMoney(check.remaining) : "—"}${check.overrun ? ` · over by ${formatMoney(check.overrun)}` : ""}`;
}

/** ADD-39: cash over (or without) the budget. */
function CashOverBudget() {
  const requests = useCashRequests({ state: "requested", limit: 200 });
  const act = useCashRequestActionMutation();
  const items = requests.data?.items ?? [];
  return (
    <SectionCard
      className={BOX}
      title={`Cash over budget (${items.length})`}
      icon={BanknoteIcon}
      description="Cash requests that do not fit what remains of an approved budget line."
    >
      <Loading query={requests} empty={items.length === 0}>
        <ul className="flex flex-col gap-2">
          {items.map((r) => (
            <Item
              key={r.id}
              title={`${r.purpose}: ${formatMoney(r.amount)}`}
              meta={`${r.requested_by_name}${r.category ? ` · ${BUDGET_CATEGORY_LABELS[r.category]}` : ""} · ${formatHarare(r.events[0]?.occurred_at ?? "")}`}
              action={
                <Decide
                  subject={r.purpose}
                  send={(decision, note, idempotencyKey) =>
                    act.mutateAsync({
                      cashRequestId: r.id,
                      action: decision,
                      body: { note },
                      idempotencyKey,
                    })
                  }
                  done={(d) =>
                    `${r.purpose}: ${d === "approve" ? "approved" : "rejected"}`
                  }
                />
              }
            >
              <p className="text-sm">{budgetText(r)}</p>
            </Item>
          ))}
        </ul>
      </Loading>
    </SectionCard>
  );
}

function fuelPlanText(request: FuelRequest): string {
  const check = request.plan_check;
  if (!check) return "No fuel plan check recorded";
  if (check.planned_l === null)
    return `${request.equipment.code} has no fuel planned for the day`;
  return `Planned ${check.planned_l} L · already issued or approved ${check.committed_l} L${check.over_l !== null ? ` · ${check.over_l} L beyond the plan` : ""}`;
}

/** ADD-58: fuel that would take a machine beyond its plan for the day. */
function FuelBeyondPlan() {
  const requests = useFuelRequests({ state: "requested", limit: 200 });
  const decide = useDecideFuelRequestMutation();
  const items = requests.data?.items ?? [];
  return (
    <SectionCard
      className={BOX}
      title={`Fuel beyond the plan (${items.length})`}
      icon={FuelIcon}
      description="Fuel within a machine's plan for the day is approved at once; beyond it, you decide."
    >
      <Loading query={requests} empty={items.length === 0}>
        <ul className="flex flex-col gap-2">
          {items.map((f) => {
            const subject = `${f.litres_requested} L for ${f.equipment.code}`;
            return (
              <Item
                key={f.id}
                title={`${subject}${f.low_fuel ? " (low fuel)" : ""}`}
                meta={`${f.reason} · ${f.requested_by_name}, ${formatHarare(f.requested_at)}`}
                action={
                  <Decide
                    subject={subject}
                    send={(decision, note, idempotencyKey) =>
                      decide.mutateAsync({
                        fuelRequestId: f.id,
                        action: decision,
                        body: { note },
                        idempotencyKey,
                      })
                    }
                    done={(d) =>
                      `${subject}: ${d === "approve" ? "approved" : "rejected"}`
                    }
                  />
                }
              >
                <p className="text-sm">{fuelPlanText(f)}</p>
              </Item>
            );
          })}
        </ul>
      </Loading>
    </SectionCard>
  );
}

/** ADD-59: everything that waits for the Boss, in one place. A requester never decides their own (INV-21). */
export function DecisionsPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Decisions"
        description="Budget lines, cash over the budget and fuel beyond the plan wait for you. Anything within the approved budget and plan was approved by the System."
      />
      <RequirePermission perm="budget.approve">
        <BudgetLines />
      </RequirePermission>
      <RequirePermission perm="cash.approve">
        <CashOverBudget />
      </RequirePermission>
      <RequirePermission perm="fuel.request.decide">
        <FuelBeyondPlan />
      </RequirePermission>
      <EmptyStateWhenNone />
    </div>
  );
}

/** Shown under the lists: a reminder that within-plan items need nothing. */
function EmptyStateWhenNone() {
  return (
    <EmptyState
      icon={ThumbsUpIcon}
      title="Within the plan, you only watch"
      description="Cash within the weekly budget and fuel within the day's plan are approved at once by the System. You see them on the Summary."
      className={cn(BOX, "py-6")}
    />
  );
}
