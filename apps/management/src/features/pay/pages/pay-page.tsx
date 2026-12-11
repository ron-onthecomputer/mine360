import { zodResolver } from "@hookform/resolvers/zod";
import {
  problemMessage,
  useActionSubmit,
  useAddPayAdjustmentMutation,
  useCreatePayRunMutation,
  useCreatePayTermsMutation,
  usePayRuns,
  usePayTerms,
  useRecalculatePayRunMutation,
  useRecordPayPaymentMutation,
  useUsers,
} from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { formatHarare, formatMoney, harareToday } from "@mine360/domain";
import {
  PAY_ADJUSTMENT_KINDS,
  PAY_BASES,
  PAY_METHODS,
  PayAdjustmentForm,
  PayPaymentForm,
  PayRunForm,
  PayTermsForm,
  FUNDING_SOURCES,
  type FundingSource,
  type PayAdjustmentKind,
  type PayBasis,
  type PayLine,
  type PayMethod,
  type PayRun,
} from "@mine360/schemas";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@mine360/ui";
import { WalletCardsIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useForm, useWatch } from "react-hook-form";
import { addDays } from "../../shared/lib/dates";

const BASIS: Record<PayBasis, string> = { hourly: "Hourly", daily: "Daily", monthly: "Monthly", output: "Output" };
const KIND: Record<PayAdjustmentKind, string> = { overtime: "Overtime (+)", allowance: "Allowance (+)", advance: "Advance (−)", deduction: "Deduction (−)" };
const METHOD: Record<PayMethod, string> = { cash: "Cash", bank_transfer: "Bank transfer", mobile_money: "Mobile money" };
const SOURCE: Record<FundingSource, string> = { site_cash: "Site cash (the cashier)", head_office: "Head office" };
const STATUS: Record<PayRun["status"], { label: string; variant: "warning" | "info" | "success" }> = {
  prepared: { label: "Waiting for an executive's approval", variant: "warning" },
  approved: { label: "Approved: pay to record", variant: "info" },
  paid: { label: "Paid", variant: "success" },
};

function Buttons({ label, state, failure, onRetry, onCancel, busy }: { label: string; state: string; failure: string | null; onRetry: () => void; onCancel: () => void; busy: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <NeedsConnectionButton type="submit" disabled={busy}>
        {label}
      </NeedsConnectionButton>
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <SaveStateIndicator state={state === "saved" ? "idle" : (state as "idle")} error={failure} onRetry={onRetry} />
    </div>
  );
}

function Select({ id, label, error, children, field }: { id: string; label: string; error?: string; children: ReactNode; field: object }) {
  return (
    <FormRow id={id} label={label} error={error}>
      <NativeSelect className="w-full" {...fieldAria(id, error, true)} {...field}>
        {children}
      </NativeSelect>
    </FormRow>
  );
}

function RunForm({ onDone }: { onDone: (run?: PayRun) => void }) {
  const today = harareToday();
  const form = useForm<PayRunForm>({ resolver: zodResolver(PayRunForm), defaultValues: { period_from: addDays(today, -6), period_to: today } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreatePayRunMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["period_from", "period_to"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const saved = await action.run(v, (idempotencyKey) => mutation.mutateAsync({ body: v, idempotencyKey }));
    if (saved) {
      toast.success("Pay run prepared: an executive approves it");
      onDone(saved);
    }
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Prepare a pay run" className={panelClass("well", "flex flex-col gap-3 p-4")}>
      <p className="text-sm">Pay is worked out from each person's pay terms, the attendance marked and the hours clocked. Each day counts once.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormRow id="pr-from" label="First day" error={errors.period_from?.message}>
          <Input type="date" {...fieldAria("pr-from", errors.period_from?.message, true)} {...form.register("period_from")} />
        </FormRow>
        <FormRow id="pr-to" label="Last day" error={errors.period_to?.message}>
          <Input type="date" {...fieldAria("pr-to", errors.period_to?.message, true)} {...form.register("period_to")} />
        </FormRow>
      </div>
      <Buttons label="Prepare the pay run" state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={() => onDone()} busy={isSubmitting} />
    </form>
  );
}

function AdjustmentForm({ run, onDone }: { run: PayRun; onDone: () => void }) {
  const form = useForm<PayAdjustmentForm>({ resolver: zodResolver(PayAdjustmentForm), defaultValues: { employee_id: "", kind: "allowance", amount: "", note: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useAddPayAdjustmentMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["employee_id", "kind", "amount", "note"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { employee_id: v.employee_id, kind: v.kind, amount: v.amount, note: v.note.trim() };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ payRunId: run.id, body, idempotencyKey }));
    if (saved) {
      toast.success(run.status === "prepared" ? "Change recorded" : "Change recorded: the pay run needs approval again");
      onDone();
    }
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Add overtime, an allowance, an advance or a deduction" className={panelClass("well", "flex flex-col gap-3 p-4")}>
      {run.status !== "prepared" ? <p className="text-sm font-semibold">This pay run is approved: a change sends it back for approval.</p> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Select id="pa-employee" label="Employee" error={errors.employee_id?.message} field={form.register("employee_id")}>
          <NativeSelectOption value="">Choose…</NativeSelectOption>
          {run.lines
            .filter((l) => l.base)
            .map((l) => (
              <NativeSelectOption key={l.employee.id} value={l.employee.id}>
                {l.employee.name}
              </NativeSelectOption>
            ))}
        </Select>
        <Select id="pa-kind" label="What" error={errors.kind?.message} field={form.register("kind")}>
          {PAY_ADJUSTMENT_KINDS.map((k) => (
            <NativeSelectOption key={k} value={k}>
              {KIND[k]}
            </NativeSelectOption>
          ))}
        </Select>
        <FormRow id="pa-amount" label="Amount" error={errors.amount?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria("pa-amount", errors.amount?.message, true)} {...form.register("amount")} />
        </FormRow>
      </div>
      <FormRow id="pa-note" label="What it is for" error={errors.note?.message}>
        <Input autoComplete="off" {...fieldAria("pa-note", errors.note?.message, true)} {...form.register("note")} />
      </FormRow>
      <Buttons label="Record the change" state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone} busy={isSubmitting} />
    </form>
  );
}

function PaymentForm({ run, line, onDone }: { run: PayRun; line: PayLine; onDone: () => void }) {
  // additions.md §L: the cashier pays from site cash (it reduces the cash book); head office pay is
  // recorded with who paid and does not touch site cash.
  const canPayCash = usePermission("pay.pay");
  const sources = FUNDING_SOURCES.filter((s) => s !== "site_cash" || canPayCash);
  const form = useForm<PayPaymentForm>({
    resolver: zodResolver(PayPaymentForm),
    defaultValues: { amount: line.balance?.amount ?? "", date: harareToday(), reference: "", method: "cash", funding_source: sources[0] ?? "head_office", paid_by: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const source = useWatch({ control: form.control, name: "funding_source" });
  const mutation = useRecordPayPaymentMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["amount", "date", "reference", "method", "funding_source", "paid_by"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      employee_id: line.employee.id, amount: v.amount, date: v.date, reference: v.reference.trim(), method: v.method, funding_source: v.funding_source,
      ...(v.funding_source === "head_office" ? { paid_by: v.paid_by.trim() } : {}),
    };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ payRunId: run.id, body, idempotencyKey }))) {
      toast.success(`Pay to ${line.employee.name} recorded`);
      onDone();
    }
  });
  const id = `pp-${line.employee.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`Record pay for ${line.employee.name}`} className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <div className="grid gap-3 sm:grid-cols-4">
        <FormRow id={`${id}-amount`} label={`Amount (${line.balance?.currency ?? "USD"})`} error={errors.amount?.message}>
          <Input inputMode="decimal" {...fieldAria(`${id}-amount`, errors.amount?.message, true)} {...form.register("amount")} />
        </FormRow>
        <FormRow id={`${id}-date`} label="Date" error={errors.date?.message}>
          <Input type="date" {...fieldAria(`${id}-date`, errors.date?.message, true)} {...form.register("date")} />
        </FormRow>
        <Select id={`${id}-method`} label="How" error={errors.method?.message} field={form.register("method")}>
          {PAY_METHODS.map((m) => (
            <NativeSelectOption key={m} value={m}>
              {METHOD[m]}
            </NativeSelectOption>
          ))}
        </Select>
        <FormRow id={`${id}-ref`} label="Reference" error={errors.reference?.message}>
          <Input autoComplete="off" {...fieldAria(`${id}-ref`, errors.reference?.message, true)} {...form.register("reference")} />
        </FormRow>
        <Select id={`${id}-source`} label="Paid from" error={errors.funding_source?.message} field={form.register("funding_source")}>
          {sources.map((s) => (
            <NativeSelectOption key={s} value={s}>
              {SOURCE[s]}
            </NativeSelectOption>
          ))}
        </Select>
        {source === "head_office" ? (
          <FormRow id={`${id}-by`} label="Who paid (a name, or Head office)" error={errors.paid_by?.message}>
            <Input autoComplete="off" {...fieldAria(`${id}-by`, errors.paid_by?.message, true)} {...form.register("paid_by")} />
          </FormRow>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">{source === "site_cash" ? "Paid by you from site cash: it comes off the cash book." : "Head office pay is recorded here; it does not touch site cash."}</p>
      <Buttons label="Record the pay" state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone} busy={isSubmitting} />
    </form>
  );
}

function money(m: PayLine["base"]) {
  return m ? formatMoney(m) : "—";
}

/**
 * additions.md §L: within USD 500 one executive approves the run's total; above it two different
 * executives. It is paid from the salaries line of the approved budget (no second spending approval).
 */
function ApprovalLine({ run }: { run: PayRun }) {
  const check = run.budget_check;
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p>
        <span className="font-semibold">
          {run.approvals_required === 2 ? `Two different executives approve` : "One executive approves"}
        </span>{" "}
        ({run.total_usd ? `total ${formatMoney(run.total_usd)}` : "a ZWG total with no rate"}, limit {formatMoney(run.limit_usd)})
        {run.status === "prepared" && run.approvals.length > 0 ? ` · ${run.approvals.length} of ${run.approvals_required}: ${run.approvals.map((a) => a.by_name).join(", ")}` : ""}
      </p>
      {check ? (
        <p data-testid="salary-budget">
          Salaries budget:{" "}
          {check.budget ? (
            <>
              {formatMoney(check.budget)} for {check.starts_on} to {check.ends_on}, {formatMoney(check.spent)} already paid on it
              {check.within ? " — within the budget" : <span className="font-semibold"> — over by {check.overrun ? formatMoney(check.overrun) : "—"}</span>}
            </>
          ) : (
            <span className="font-semibold">Not configured — no approved salaries line this week</span>
          )}
        </p>
      ) : null}
    </div>
  );
}

function RunDetail({ run }: { run: PayRun }) {
  const canManage = usePermission("pay.manage");
  const canPay = usePermission(["pay.manage", "pay.pay"]);
  const [open, setOpen] = useState<null | "adjust" | string>(null);
  const recalc = useRecalculatePayRunMutation();
  const action = useActionSubmit({ setError: () => undefined, fields: [] });
  const doRecalc = () => void action.run({ r: run.id, v: run.version }, (idempotencyKey) => recalc.mutateAsync({ payRunId: run.id, idempotencyKey }));
  const status = STATUS[run.status];
  return (
    <section aria-label={`Pay run ${run.period_from} to ${run.period_to}`} className={panelClass("card", "flex flex-col gap-3")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          {run.period_from} to {run.period_to} · version {run.version}
        </h2>
        <Badge variant={status.variant} data-status={run.status}>
          {status.label}
        </Badge>
      </div>
      <p className="text-sm">
        Prepared by {run.prepared_by_name}, {formatHarare(run.prepared_at)}
        {run.approved_by_name && run.approved_at ? ` · approved by ${run.approved_by_name}, ${formatHarare(run.approved_at)}` : ""}
        {run.employees_without_terms > 0 ? ` · ${run.employees_without_terms} employee(s) without pay terms` : ""}
      </p>
      {run.totals.map((t) => (
        <p key={t.currency} className="text-sm">
          <span className="font-semibold">Due {formatMoney(t.due)}</span> · paid {formatMoney(t.paid)} · outstanding {formatMoney(t.outstanding)}
        </p>
      ))}
      <ApprovalLine run={run} />
      <div className="overflow-x-auto">
        <Table>
          <TableCaption className="sr-only">Pay per employee</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Employee</TableHead>
              <TableHead>Worked out from</TableHead>
              <TableHead className="text-right">Base</TableHead>
              <TableHead>Changes</TableHead>
              <TableHead className="text-right">Due</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead className="text-right">Balance</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {run.lines.map((l) => (
              <TableRow key={l.employee.id} data-employee={l.employee.id}>
                <TableCell className="font-semibold">{l.employee.name}</TableCell>
                <TableCell className="text-sm whitespace-normal">
                  {l.missing ? <span className="font-semibold">{l.missing}</span> : l.breakdown.join("; ")}
                  <span className="block text-muted-foreground">
                    {l.days_present} day(s) present · {l.hours_clocked} h clocked{l.basis ? ` · ${BASIS[l.basis]}` : ""}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{money(l.base)}</TableCell>
                <TableCell className="text-sm whitespace-normal">
                  {l.adjustments.map((a) => `${KIND[a.kind]} ${formatMoney(a.amount)}: ${a.note}`).join("; ") || "—"}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{money(l.amount_due)}</TableCell>
                <TableCell className="text-right tabular-nums">{money(l.paid)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {money(l.balance)}
                  {l.payments.map((p) => (
                    <span key={p.id} className="block text-xs font-normal text-muted-foreground">
                      {formatMoney(p.amount)} {SOURCE[p.funding_source].toLowerCase()} · {p.paid_by_name} · {p.reference}
                    </span>
                  ))}
                </TableCell>
                <TableCell>
                  {canPay && run.status === "approved" && l.balance && Number(l.balance.amount) > 0 ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(l.employee.id)}>
                      Record pay
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {open && open !== "adjust" ? (
        (() => {
          const line = run.lines.find((l) => l.employee.id === open);
          return line ? <PaymentForm run={run} line={line} onDone={() => setOpen(null)} /> : null;
        })()
      ) : open === "adjust" ? (
        <AdjustmentForm run={run} onDone={() => setOpen(null)} />
      ) : canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          {run.lines.some((l) => l.payments.length > 0) ? null : (
            <Button type="button" variant="outline" onClick={() => setOpen("adjust")}>
              Add overtime, an allowance, an advance or a deduction
            </Button>
          )}
          {run.status === "prepared" ? (
            <>
              <NeedsConnectionButton variant="outline" onClick={doRecalc}>
                Recalculate from the records
              </NeedsConnectionButton>
              <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={doRecalc} />
            </>
          ) : null}
        </div>
      ) : null}
      <details className="text-sm">
        <summary className="cursor-pointer font-semibold">Activity history</summary>
        <ol className="mt-2 flex flex-col gap-1">
          {run.history.map((h, i) => (
            <li key={`${h.at}-${i}`}>
              {formatHarare(h.at)} · {h.actor_name} · {h.kind.replaceAll("_", " ")}
              {h.note ? ` — ${h.note}` : ""}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

function TermsForm({ onDone }: { onDone: () => void }) {
  const employees = (useUsers({ limit: 200 }).data?.items ?? []).filter((u) => u.role === "employee" && u.active);
  const form = useForm<PayTermsForm>({ resolver: zodResolver(PayTermsForm), defaultValues: { employee_id: "", basis: "daily", currency: "USD", rate: "", output_unit: "", effective_from: harareToday() } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreatePayTermsMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["employee_id", "basis", "rate", "output_unit", "effective_from"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { employee_id: v.employee_id, basis: v.basis, currency: v.currency, rate: v.rate, effective_from: v.effective_from, ...(v.basis === "output" && v.output_unit?.trim() ? { output_unit: v.output_unit.trim() } : {}) };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }))) {
      toast.success("Pay terms saved");
      onDone();
    }
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Set pay terms" className={panelClass("well", "flex flex-col gap-3 p-4")}>
      <p className="text-sm text-muted-foreground">New terms close the current ones the day before they start. Every figure is entered; nothing is assumed.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Select id="pt-employee" label="Employee" error={errors.employee_id?.message} field={form.register("employee_id")}>
          <NativeSelectOption value="">Choose…</NativeSelectOption>
          {employees.map((e) => (
            <NativeSelectOption key={e.id} value={e.id}>
              {e.name}
            </NativeSelectOption>
          ))}
        </Select>
        <Select id="pt-basis" label="Paid" error={errors.basis?.message} field={form.register("basis")}>
          {PAY_BASES.map((b) => (
            <NativeSelectOption key={b} value={b}>
              {BASIS[b]}
            </NativeSelectOption>
          ))}
        </Select>
        <Select id="pt-currency" label="Currency" field={form.register("currency")}>
          <NativeSelectOption value="USD">USD</NativeSelectOption>
          <NativeSelectOption value="ZWG">ZWG</NativeSelectOption>
        </Select>
        <FormRow id="pt-rate" label="Rate" error={errors.rate?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria("pt-rate", errors.rate?.message, true)} {...form.register("rate")} />
        </FormRow>
        <FormRow id="pt-unit" label="Per (output only, e.g. t)" error={errors.output_unit?.message}>
          <Input autoComplete="off" {...fieldAria("pt-unit", errors.output_unit?.message)} {...form.register("output_unit")} />
        </FormRow>
        <FormRow id="pt-from" label="From" error={errors.effective_from?.message}>
          <Input type="date" {...fieldAria("pt-from", errors.effective_from?.message, true)} {...form.register("effective_from")} />
        </FormRow>
      </div>
      <Buttons label="Save the terms" state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone} busy={isSubmitting} />
    </form>
  );
}

/** ADD-73: pay terms, restricted to pay.manage and pay.approve; never on general screens. */
function Terms() {
  const terms = usePayTerms({ limit: 200 });
  const canManage = usePermission("pay.manage");
  const [adding, setAdding] = useState(false);
  const current = (terms.data?.items ?? []).filter((t) => t.effective_to === null);
  return (
    <section aria-label="Pay terms" className={panelClass("card", "flex flex-col gap-3")}>
      <h2 className="font-semibold">Pay terms (restricted)</h2>
      {terms.isPending ? (
        <Skeleton className="h-20 w-full" />
      ) : terms.error ? (
        <ErrorState message={problemMessage(terms.error).detail} onRetry={() => void terms.refetch()} />
      ) : current.length === 0 ? (
        <p className="text-sm">No pay terms set.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {current.map((t) => (
            <li key={t.id}>
              <span className="font-semibold">{t.employee.name}</span>: {BASIS[t.basis]} {formatMoney(t.rate)}
              {t.output_unit ? ` a ${t.output_unit}` : ""} from {t.effective_from} (set by {t.set_by_name})
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        adding ? (
          <TermsForm onDone={() => setAdding(false)} />
        ) : (
          <Button type="button" variant="outline" className="self-start" onClick={() => setAdding(true)}>
            Set pay terms
          </Button>
        )
      ) : null}
    </section>
  );
}

/**
 * Plans › Pay (ADD-73, ADD-74): the Site manager prepares pay runs from pay terms and approved
 * attendance; an executive approves them in the Executive portal; pay is then recorded with its
 * reference. A change after approval needs approval again.
 */
export function PayPage() {
  const canManage = usePermission("pay.manage");
  const canSeeTerms = usePermission(["pay.manage", "pay.approve"]);
  const runs = usePayRuns({ limit: 50 });
  const [preparing, setPreparing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const items = runs.data?.items ?? [];
  const run = items.find((r) => r.id === selected) ?? items[0];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Pay" />
      {canManage ? (
        preparing ? (
          <RunForm
            onDone={(saved) => {
              setPreparing(false);
              if (saved) setSelected(saved.id);
            }}
          />
        ) : (
          <Button type="button" className="self-start" onClick={() => setPreparing(true)}>
            Prepare a pay run
          </Button>
        )
      ) : null}
      {runs.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading pay runs" />
      ) : runs.error ? (
        <ErrorState title={problemMessage(runs.error).title} message={problemMessage(runs.error).detail} onRetry={() => void runs.refetch()} />
      ) : !run ? (
        <EmptyState icon={WalletCardsIcon} title="No pay run prepared yet" />
      ) : (
        <>
          {items.length > 1 ? (
            <FormRow id="pay-run-pick" label="Pay run">
              <NativeSelect className="w-full max-w-sm" id="pay-run-pick" value={run.id} onChange={(e) => setSelected(e.target.value)}>
                {items.map((r) => (
                  <NativeSelectOption key={r.id} value={r.id}>
                    {r.period_from} to {r.period_to} · {STATUS[r.status].label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </FormRow>
          ) : null}
          <RunDetail run={run} />
        </>
      )}
      {canSeeTerms ? <Terms /> : null}
    </div>
  );
}
