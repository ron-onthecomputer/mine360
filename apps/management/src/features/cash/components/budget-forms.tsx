import { zodResolver } from "@hookform/resolvers/zod";
import { useAddBudgetLineMutation, useCreateBudgetPlanMutation, useDecideBudgetLineMutation } from "@mine360/api-client";
import { BUDGET_CATEGORY_LABELS, formatDateRange } from "@mine360/domain";
import {
  BUDGET_CATEGORIES,
  BudgetDecisionForm,
  BudgetLineForm,
  BudgetPlanForm,
  type BudgetCategory,
  type BudgetLine,
  type BudgetPlan,
  type CreateBudgetPlanRequest,
} from "@mine360/schemas";
import { Button, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, panelClass, SaveStateIndicator, Textarea, toast } from "@mine360/ui";
import { CheckIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useActionSubmit } from "../../shared/hooks/use-action-submit";
import { addDays } from "../lib/budget";

const EMPTY_AMOUNTS = Object.fromEntries(BUDGET_CATEGORIES.map((c) => [c, ""])) as Record<BudgetCategory, string>;

/**
 * ADD-38: the Site manager plans a period's cash by category (a week by default). Each line waits
 * for the Boss. Needs the server (INV-23); Retry reuses the Idempotency-Key (INV-09); the server's
 * overlap and amount errors land on their fields.
 */
export function PlanBudgetForm({ startsOn, onDone }: { startsOn: string; onDone: () => void }) {
  const form = useForm<BudgetPlanForm>({
    resolver: zodResolver(BudgetPlanForm),
    defaultValues: { starts_on: startsOn, ends_on: addDays(startsOn, 6), currency: "USD", note: "", amounts: EMPTY_AMOUNTS },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateBudgetPlanMutation();
  // The server's lines[i] errors land on the amount of the i-th category sent (the non-empty ones, in order).
  const sentCategories = () => BUDGET_CATEGORIES.filter((c) => form.getValues(`amounts.${c}`).trim() !== "");
  const action = useActionSubmit({
    setError: form.setError,
    fields: ["starts_on", "ends_on", "currency", "note", ...BUDGET_CATEGORIES.map((c) => `amounts.${c}` as const)],
    mapField: (path) => {
      const line = /^lines\[(\d+)\]/.exec(path);
      return line ? `amounts.${sentCategories()[Number(line[1])] ?? "fuel"}` : path;
    },
  });

  const onSubmit = form.handleSubmit(async (v) => {
    const categories = BUDGET_CATEGORIES.filter((c) => v.amounts[c] !== "");
    const body: CreateBudgetPlanRequest = {
      starts_on: v.starts_on,
      ends_on: v.ends_on,
      currency: v.currency,
      note: v.note?.trim() || undefined,
      lines: categories.map((category) => ({ category, amount: { amount: v.amounts[category], currency: v.currency } })),
    };
    const plan = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
    if (plan) {
      toast.success(`Plan for ${formatDateRange(plan.starts_on, plan.ends_on)} sent to the Boss`);
      onDone();
    }
  });

  return (
    <form noValidate onSubmit={onSubmit} aria-label="Plan a budget" className={panelClass("card", "flex flex-col gap-4")}>
      <h2 className="text-lg font-medium">Plan a budget</h2>
      <p className="text-sm text-muted-foreground">
        One amount per category; leave a category empty if it needs no cash. The Boss approves or rejects each line. Cash within an approved line
        is approved at once; anything over it goes to the Boss.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <FormRow id="bp-start" label="First day" error={errors.starts_on?.message}>
          <Input type="date" {...fieldAria("bp-start", errors.starts_on?.message, true)} {...form.register("starts_on")} />
        </FormRow>
        <FormRow id="bp-end" label="Last day" error={errors.ends_on?.message} hint="A week by default, at most 31 days">
          <Input type="date" {...fieldAria("bp-end", errors.ends_on?.message, true)} {...form.register("ends_on")} />
        </FormRow>
        <FormRow id="bp-currency" label="Currency" error={errors.currency?.message}>
          <NativeSelect className="w-full" {...fieldAria("bp-currency", errors.currency?.message)} {...form.register("currency")}>
            <NativeSelectOption value="USD">USD</NativeSelectOption>
            <NativeSelectOption value="ZWG">ZWG</NativeSelectOption>
          </NativeSelect>
        </FormRow>
      </div>
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold">Amount per category</legend>
        {BUDGET_CATEGORIES.map((c) => {
          const id = `bp-${c}`;
          const error = errors.amounts?.[c]?.message;
          return (
            <FormRow key={c} id={id} label={`${BUDGET_CATEGORY_LABELS[c]} budget`} error={error}>
              <Input inputMode="decimal" autoComplete="off" placeholder="None" {...fieldAria(id, error)} {...form.register(`amounts.${c}`)} />
            </FormRow>
          );
        })}
      </fieldset>
      <FormRow id="bp-note" label="Note (optional)" error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria("bp-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          Send to the Boss
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

/** ADD-38: a category the plan does not have yet, or one proposed again after the Boss rejected it. */
export function AddLineForm({ plan, onDone }: { plan: BudgetPlan; onDone: () => void }) {
  const taken = new Set(plan.lines.filter((l) => l.state !== "rejected").map((l) => l.category));
  const free = BUDGET_CATEGORIES.filter((c) => !taken.has(c));
  const form = useForm<BudgetLineForm>({ resolver: zodResolver(BudgetLineForm), defaultValues: { category: free[0] ?? "other", amount: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useAddBudgetLineMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["category", "amount"], mapField: (path) => (path.startsWith("amount") ? "amount" : path) });
  const id = `bl-${plan.id}`;

  const onSubmit = form.handleSubmit(async (v) => {
    const body = { category: v.category, amount: { amount: v.amount, currency: plan.currency } };
    const saved = await action.run({ plan: plan.id, body }, (idempotencyKey) => mutation.mutateAsync({ planId: plan.id, body, idempotencyKey }));
    if (saved) {
      toast.success(`${BUDGET_CATEGORY_LABELS[v.category]} line sent to the Boss`);
      onDone();
    }
  });

  if (free.length === 0) return <p className="text-sm text-muted-foreground">Every category already has a line.</p>;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`Add a line to ${formatDateRange(plan.starts_on, plan.ends_on)}`} className={panelClass("well", "flex flex-col gap-3")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormRow id={`${id}-category`} label="Category" error={errors.category?.message}>
          <NativeSelect className="w-full" {...fieldAria(`${id}-category`, errors.category?.message)} {...form.register("category")}>
            {free.map((c) => (
              <NativeSelectOption key={c} value={c}>
                {BUDGET_CATEGORY_LABELS[c]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id={`${id}-amount`} label={`Amount (${plan.currency})`} error={errors.amount?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${id}-amount`, errors.amount?.message, true)} {...form.register("amount")} />
        </FormRow>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Send line to the Boss
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

/**
 * ADD-38: the Boss approves or rejects one line; a rejection needs a reason. Needs the server
 * (INV-23); the proposer never decides their own line (INV-21; the server refuses it too).
 */
export function LineDecision({ plan, line }: { plan: BudgetPlan; line: BudgetLine }) {
  const [rejecting, setRejecting] = useState(false);
  const form = useForm<BudgetDecisionForm>({ resolver: zodResolver(BudgetDecisionForm), defaultValues: { decision: "approved", note: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useDecideBudgetLineMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["note"] });
  const category = BUDGET_CATEGORY_LABELS[line.category];
  const id = `bd-${line.id}`;

  const onSubmit = form.handleSubmit(async (v) => {
    const body = { decision: v.decision, note: v.note?.trim() || undefined };
    const saved = await action.run({ line: line.id, body }, (idempotencyKey) =>
      mutation.mutateAsync({ planId: plan.id, lineId: line.id, body, idempotencyKey }),
    );
    if (saved) toast.success(`${category} line ${v.decision}`);
  });
  const submitAs = (decision: BudgetDecisionForm["decision"]) => {
    form.setValue("decision", decision);
    void onSubmit();
  };

  return (
    <form
      noValidate
      aria-label={`Decide the ${category} line`}
      onSubmit={(e) => {
        e.preventDefault();
        submitAs(rejecting ? "rejected" : "approved");
      }}
      className="flex flex-col gap-2"
    >
      {rejecting ? (
        <FormRow id={id} label="Why is it rejected?" error={errors.note?.message}>
          <Textarea rows={2} {...fieldAria(id, errors.note?.message, true)} {...form.register("note")} />
        </FormRow>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {rejecting ? (
          <>
            <NeedsConnectionButton type="submit" size="sm" variant="destructive" disabled={isSubmitting}>
              Reject {category}
            </NeedsConnectionButton>
            <Button type="button" size="sm" variant="outline" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <NeedsConnectionButton type="button" size="sm" disabled={isSubmitting} onClick={() => submitAs("approved")}>
              <CheckIcon aria-hidden="true" />
              Approve {category}
            </NeedsConnectionButton>
            <NeedsConnectionButton type="button" size="sm" variant="outline" onClick={() => setRejecting(true)}>
              <XIcon aria-hidden="true" />
              Reject {category}
            </NeedsConnectionButton>
          </>
        )}
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} />
      </div>
    </form>
  );
}
