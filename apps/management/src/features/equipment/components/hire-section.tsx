import { zodResolver } from "@hookform/resolvers/zod";
import {
  problemMessage,
  useActionSubmit,
  useCreateHireAgreementMutation,
  useEndHireAgreementMutation,
  useHireAgreement,
  useHireAgreements,
  useRecordHireMoneyMutation,
  useRecordHireTimeMutation,
  useVerifyHireTimeMutation,
} from "@mine360/api-client";
import { RequirePermission, useMe, usePermission } from "@mine360/auth";
import { formatHarare, formatMoney, formatQty, harareToday } from "@mine360/domain";
import {
  HireAgreementForm,
  HireMoneyForm,
  HireTimeEntryForm,
  type CreateHireAgreementRequest,
  type Equipment,
  type HireAgreement,
  type HireAgreementDetail,
  type HireTimeEntry,
} from "@mine360/schemas";
import { Badge, Button, ErrorState, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, panelClass, SaveStateIndicator, Skeleton, Textarea, toast } from "@mine360/ui";
import { CircleCheckIcon, CircleDashedIcon, HandshakeIcon } from "lucide-react";
import { OvertimeTermsPanel } from "./overtime-terms";
import { useState, type ReactNode } from "react";
import { useForm, useWatch } from "react-hook-form";

const BASIS: Record<HireAgreement["rate_basis"], string> = { hourly: "an hour", daily: "a day", weekly: "a week", other: "(see the note)" };
const STANDBY: Record<HireAgreement["standby_rule"], string> = { not_charged: "Not charged", full_rate: "Charged at the full rate", part_rate: "Charged at part of the rate" };
const PARTY = { owner: "The owner", site: "Riverbed (site)" } as const;
const num = (v: string | undefined) => (v === undefined || v.trim() === "" ? undefined : Number(v));

function FormButtons({ label, state, failure, onRetry, onCancel, busy }: { label: string; state: string; failure: string | null; onRetry: () => void; onCancel: () => void; busy: boolean }) {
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

function AgreementForm({ equipment, onDone }: { equipment: Equipment; onDone: () => void }) {
  const form = useForm<HireAgreementForm>({
    resolver: zodResolver(HireAgreementForm),
    defaultValues: {
      supplier: "", reference: "", document: "", starts_on: harareToday(), ends_on: "", currency: "USD", rate: "", rate_basis: "hourly", rate_basis_note: "",
      minimum_hours_per_day: "", standby_rule: "not_charged", standby_pct: "", breakdown_rule: "not_charged", overtime_rule: "", fuel_by: "site",
      maintenance_by: "owner", opening_meter_h: "",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const [basis, standby] = useWatch({ control: form.control, name: ["rate_basis", "standby_rule"] });
  const mutation = useCreateHireAgreementMutation();
  // An equipment_id problem (already on hire) is shown in the failure message beside the button.
  const action = useActionSubmit({
    setError: form.setError,
    fields: ["supplier", "reference", "document", "starts_on", "ends_on", "rate", "rate_basis_note", "minimum_hours_per_day", "standby_pct", "overtime_rule", "opening_meter_h"],
  });
  const onSubmit = form.handleSubmit(async (v) => {
    const body: CreateHireAgreementRequest = {
      equipment_id: equipment.id, supplier: v.supplier.trim(), reference: v.reference.trim(), starts_on: v.starts_on, currency: v.currency, rate: v.rate,
      rate_basis: v.rate_basis, standby_rule: v.standby_rule, breakdown_rule: v.breakdown_rule, fuel_by: v.fuel_by, maintenance_by: v.maintenance_by,
      ...(v.document?.trim() ? { document: v.document.trim() } : {}),
      ...(v.ends_on ? { ends_on: v.ends_on } : {}),
      ...(v.rate_basis === "other" && v.rate_basis_note?.trim() ? { rate_basis_note: v.rate_basis_note.trim() } : {}),
      ...(v.rate_basis === "hourly" && num(v.minimum_hours_per_day) !== undefined ? { minimum_hours_per_day: num(v.minimum_hours_per_day) } : {}),
      ...(v.standby_rule === "part_rate" ? { standby_pct: num(v.standby_pct) } : {}),
      ...(v.overtime_rule?.trim() ? { overtime_rule: v.overtime_rule.trim() } : {}),
      ...(num(v.opening_meter_h) !== undefined ? { opening_meter_h: num(v.opening_meter_h) } : {}),
    };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
    if (saved) {
      toast.success(`Hire agreement for ${equipment.code} recorded`);
      onDone();
    }
  });
  const row = (name: keyof HireAgreementForm, label: string, input: ReactNode) => (
    <FormRow id={`hire-${name}`} label={label} error={errors[name]?.message}>
      {input}
    </FormRow>
  );
  const text = (name: keyof HireAgreementForm, label: string, type = "text") =>
    row(name, label, <Input type={type} inputMode={type === "decimal" ? "decimal" : undefined} autoComplete="off" {...fieldAria(`hire-${name}`, errors[name]?.message)} {...form.register(name)} />);
  const select = (name: keyof HireAgreementForm, label: string, options: Record<string, string>) =>
    row(
      name,
      label,
      <NativeSelect className="w-full" {...fieldAria(`hire-${name}`, errors[name]?.message)} {...form.register(name)}>
        {Object.entries(options).map(([value, text]) => (
          <NativeSelectOption key={value} value={value}>
            {text}
          </NativeSelectOption>
        ))}
      </NativeSelect>,
    );
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`Hire agreement for ${equipment.code}`} className={panelClass("well", "flex flex-col gap-3 p-4")}>
      <p className="text-sm text-muted-foreground">Enter the agreement as signed. Rules it states in words stay in words; nothing is assumed.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {text("supplier", "Owner or supplier")}
        {text("reference", "Agreement reference")}
        {text("document", "Where the signed copy is kept (optional)")}
        {text("starts_on", "Starts on", "date")}
        {text("ends_on", "Ends on (optional)", "date")}
        {select("currency", "Currency", { USD: "USD", ZWG: "ZWG" })}
        {text("rate", "Rate", "decimal")}
        {select("rate_basis", "Rate basis", { hourly: "Per hour", daily: "Per day", weekly: "Per week", other: "Other" })}
        {basis === "other" ? text("rate_basis_note", "How the rate is applied") : null}
        {basis === "hourly" ? text("minimum_hours_per_day", "Minimum charged hours a day (optional, h)", "decimal") : null}
        {select("standby_rule", "Standby time", STANDBY)}
        {standby === "part_rate" ? text("standby_pct", "Part of the rate for standby (%)", "decimal") : null}
        {select("breakdown_rule", "Breakdown time", { not_charged: "Not charged", charged: "Charged" })}
        {select("fuel_by", "Fuel supplied by", PARTY)}
        {select("maintenance_by", "Maintenance paid by", PARTY)}
        {text("opening_meter_h", "Opening meter reading (optional, h)", "decimal")}
      </div>
      {row("overtime_rule", "How overtime is charged (optional, as the agreement says)", <Textarea rows={2} {...fieldAria("hire-overtime_rule", errors.overtime_rule?.message)} {...form.register("overtime_rule")} />)}
      <FormButtons label="Save the agreement" state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone} busy={isSubmitting} />
    </form>
  );
}

function TimeForm({ agreement, onDone }: { agreement: HireAgreement; onDone: () => void }) {
  const form = useForm<HireTimeEntryForm>({ resolver: zodResolver(HireTimeEntryForm), defaultValues: { date: harareToday(), meter_start_h: "", meter_end_h: "", working_h: "", standby_h: "0", breakdown_h: "0", note: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useRecordHireTimeMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["date", "meter_start_h", "meter_end_h", "working_h", "standby_h", "breakdown_h", "note"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      date: v.date, working_h: Number(v.working_h), standby_h: Number(v.standby_h), breakdown_h: Number(v.breakdown_h),
      ...(num(v.meter_start_h) !== undefined ? { meter_start_h: num(v.meter_start_h) } : {}),
      ...(num(v.meter_end_h) !== undefined ? { meter_end_h: num(v.meter_end_h) } : {}),
      ...(v.note?.trim() ? { note: v.note.trim() } : {}),
    };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ agreementId: agreement.id, body, idempotencyKey }));
    if (saved) {
      toast.success("Time recorded: a different person verifies it");
      onDone();
    }
  });
  const field = (name: keyof HireTimeEntryForm, label: string, type = "decimal") => (
    <FormRow id={`hte-${name}`} label={label} error={errors[name]?.message}>
      <Input type={type === "date" ? "date" : "text"} inputMode={type === "decimal" ? "decimal" : undefined} autoComplete="off" {...fieldAria(`hte-${name}`, errors[name]?.message)} {...form.register(name)} />
    </FormRow>
  );
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Record a day's time" className={panelClass("well", "flex flex-col gap-3 p-4")}>
      <div className="grid gap-3 sm:grid-cols-3">
        {field("date", "Day", "date")}
        {field("meter_start_h", "Meter at start (optional, h)")}
        {field("meter_end_h", "Meter at end (optional, h)")}
        {field("working_h", "Working (h)")}
        {field("standby_h", "Standby (h)")}
        {field("breakdown_h", "Breakdown (h)")}
      </div>
      <FormRow id="hte-note" label="Note (optional)" error={errors.note?.message}>
        <Input autoComplete="off" {...fieldAria("hte-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <FormButtons label="Record the time" state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone} busy={isSubmitting} />
    </form>
  );
}

function MoneyForm({ agreement, kind, onDone }: { agreement: HireAgreement; kind: "invoice" | "payment"; onDone: () => void }) {
  const form = useForm<HireMoneyForm>({ resolver: zodResolver(HireMoneyForm), defaultValues: { reference: "", date: harareToday(), amount: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useRecordHireMoneyMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["reference", "date", "amount"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { reference: v.reference.trim(), date: v.date, amount: v.amount };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ agreementId: agreement.id, kind, body, idempotencyKey }));
    if (saved) {
      toast.success(kind === "invoice" ? "Supplier invoice recorded" : "Payment recorded");
      onDone();
    }
  });
  const id = `hm-${kind}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={kind === "invoice" ? "Record a supplier invoice" : "Record a payment"} className={panelClass("well", "flex flex-col gap-3 p-4")}>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormRow id={`${id}-ref`} label={kind === "invoice" ? "Invoice number" : "Payment reference"} error={errors.reference?.message}>
          <Input autoComplete="off" {...fieldAria(`${id}-ref`, errors.reference?.message, true)} {...form.register("reference")} />
        </FormRow>
        <FormRow id={`${id}-date`} label="Date" error={errors.date?.message}>
          <Input type="date" {...fieldAria(`${id}-date`, errors.date?.message, true)} {...form.register("date")} />
        </FormRow>
        <FormRow id={`${id}-amount`} label={`Amount (${agreement.rate.currency})`} error={errors.amount?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${id}-amount`, errors.amount?.message, true)} {...form.register("amount")} />
        </FormRow>
      </div>
      <FormButtons label={kind === "invoice" ? "Record the invoice" : "Record the payment"} state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone} busy={isSubmitting} />
    </form>
  );
}

function EntryRow({ agreement, entry }: { agreement: HireAgreement; entry: HireTimeEntry }) {
  const me = useMe();
  const canVerify = usePermission("equipment.register.edit");
  const mutation = useVerifyHireTimeMutation();
  const action = useActionSubmit({ setError: () => undefined, fields: [] });
  const verify = () => void action.run({ e: entry.id }, (idempotencyKey) => mutation.mutateAsync({ agreementId: agreement.id, entryId: entry.id, idempotencyKey }));
  return (
    <li className="flex flex-col gap-1 border-l-2 pl-3 text-sm" data-entry={entry.id}>
      <span className="font-semibold">
        {entry.date}: {formatQty(entry.chargeable.quantity, entry.chargeable.unit === "h" ? "h" : entry.chargeable.quantity === 1 ? "day" : "days")} chargeable ·{" "}
        {entry.cost ? formatMoney(entry.cost) : "cost not calculated"}
        {entry.overtime_h ? ` · ${formatQty(entry.overtime_h, "h")} overtime` : ""}
      </span>
      <span>{entry.basis.join(" · ")}</span>
      <span className="text-muted-foreground">
        {entry.meter_start_h !== null && entry.meter_end_h !== null ? `Meter ${entry.meter_start_h}–${entry.meter_end_h} h · ` : ""}
        Recorded by {entry.recorded_by_name}, {formatHarare(entry.recorded_at)}
        {entry.note ? ` — "${entry.note}"` : ""}
      </span>
      {entry.verified_by_name && entry.verified_at ? (
        <span className="flex items-center gap-1">
          <CircleCheckIcon aria-hidden="true" className="size-4" />
          Verified by {entry.verified_by_name}, {formatHarare(entry.verified_at)}
        </span>
      ) : (
        <span className="flex flex-wrap items-center gap-2">
          <CircleDashedIcon aria-hidden="true" className="size-4" />
          Not verified: not counted in the cost yet.
          {canVerify && agreement.status === "active" ? (
            me?.name === entry.recorded_by_name ? (
              <span className="text-muted-foreground">You recorded it: a different person verifies.</span>
            ) : (
              <NeedsConnectionButton size="sm" onClick={verify}>
                Verify {entry.date}
              </NeedsConnectionButton>
            )
          ) : null}
          <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={verify} />
        </span>
      )}
    </li>
  );
}

function EndButton({ agreement }: { agreement: HireAgreement }) {
  const mutation = useEndHireAgreementMutation();
  const action = useActionSubmit({ setError: () => undefined, fields: [] });
  const end = () => void action.run({ end: agreement.id }, (idempotencyKey) => mutation.mutateAsync({ agreementId: agreement.id, body: { ends_on: harareToday() }, idempotencyKey }));
  return (
    <span className="flex flex-wrap items-center gap-2">
      <NeedsConnectionButton variant="outline" onClick={end}>
        End the hire today
      </NeedsConnectionButton>
      <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={end} />
    </span>
  );
}

type Open = null | "time" | "invoice" | "payment";

function AgreementDetail({ detail }: { detail: HireAgreementDetail }) {
  const [open, setOpen] = useState<Open>(null);
  const a = detail.agreement;
  const t = detail.totals;
  const done = () => setOpen(null);
  const chargeUnit = t.chargeable.unit === "h" ? "h" : "days";
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">
          {a.supplier} · {a.reference}
        </span>
        <Badge variant={a.status === "active" ? "info" : "outline"}>{a.status === "active" ? "On hire" : "Hire ended"}</Badge>
      </div>
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">Period</dt>
        <dd>
          {a.starts_on} – {a.ends_on ?? "open"}
        </dd>
        <dt className="text-muted-foreground">Rate</dt>
        <dd>
          {formatMoney(a.rate)} {BASIS[a.rate_basis]}
          {a.rate_basis_note ? ` — ${a.rate_basis_note}` : ""}
          {a.minimum_hours_per_day !== null ? ` · at least ${a.minimum_hours_per_day} h a day` : ""}
        </dd>
        <dt className="text-muted-foreground">Standby</dt>
        <dd>
          {STANDBY[a.standby_rule]}
          {a.standby_pct !== null ? ` (${a.standby_pct} %)` : ""}
        </dd>
        <dt className="text-muted-foreground">Breakdowns</dt>
        <dd>{a.breakdown_rule === "charged" ? "Charged" : "Not charged"}</dd>
        <dt className="text-muted-foreground">Overtime (as written)</dt>
        <dd>{a.overtime_rule ?? "Not stated"}</dd>
        <dt className="text-muted-foreground">Fuel · maintenance</dt>
        <dd>
          {PARTY[a.fuel_by]} supplies fuel · {PARTY[a.maintenance_by].toLowerCase()} pays maintenance
        </dd>
        <dt className="text-muted-foreground">Meter</dt>
        <dd>
          Opening {a.opening_meter_h ?? "not recorded"} h · closing {a.closing_meter_h ?? "not recorded"} h
        </dd>
        <dt className="text-muted-foreground">Signed copy</dt>
        <dd>{a.document ?? "Not recorded"}</dd>
      </dl>
      <section aria-label="Hire cost" className={panelClass("well", "grid gap-2 p-3 sm:grid-cols-3")}>
        <p>
          <span className="block text-muted-foreground">Productive (working)</span>
          <span className="font-semibold tabular-nums">{formatQty(t.productive_h, "h")}</span>
        </p>
        <p>
          <span className="block text-muted-foreground">Chargeable (verified)</span>
          <span className="font-semibold tabular-nums">
            {t.chargeable.quantity} {chargeUnit}
          </span>
        </p>
        <p>
          <span className="block text-muted-foreground">Overtime (verified)</span>
          <span className="font-semibold tabular-nums">{t.overtime_h !== null ? formatQty(t.overtime_h, "h") : "No overtime terms"}</span>
        </p>
        <p>
          <span className="block text-muted-foreground">Hire cost incurred</span>
          <span className="font-semibold tabular-nums">{t.cost_incurred ? formatMoney(t.cost_incurred) : "Not calculated (rate basis other)"}</span>
        </p>
        <p>
          <span className="block text-muted-foreground">Invoiced</span>
          <span className="font-semibold tabular-nums">{formatMoney(t.invoiced)}</span>
        </p>
        <p>
          <span className="block text-muted-foreground">Paid</span>
          <span className="font-semibold tabular-nums">{formatMoney(t.paid)}</span>
        </p>
        <p>
          <span className="block text-muted-foreground">Balance (invoiced − paid)</span>
          <span className="font-semibold tabular-nums">{formatMoney(t.balance)}</span>
        </p>
        <p className="text-xs text-muted-foreground sm:col-span-3">
          Hire cost only: fuel and running costs are kept apart. {t.unverified_entries > 0 ? `${t.unverified_entries} day(s) wait for verification and are not counted yet.` : ""}
        </p>
      </section>
      <OvertimeTermsPanel agreement={a} terms={detail.overtime_terms} />
      {detail.entries.length > 0 ? (
        <ul aria-label="Time on the machine" className="flex flex-col gap-2">
          {detail.entries.map((e) => (
            <EntryRow key={e.id} agreement={a} entry={e} />
          ))}
        </ul>
      ) : (
        <p>No time recorded yet.</p>
      )}
      {detail.invoices.length + detail.payments.length > 0 ? (
        <ul aria-label="Invoices and payments" className="flex flex-col gap-1">
          {detail.invoices.map((m) => (
            <li key={m.id}>
              Invoice {m.reference}, {m.date}: {formatMoney(m.amount)} (recorded by {m.recorded_by_name})
            </li>
          ))}
          {detail.payments.map((m) => (
            <li key={m.id}>
              Payment {m.reference}, {m.date}: {formatMoney(m.amount)} (recorded by {m.recorded_by_name})
            </li>
          ))}
        </ul>
      ) : null}
      {a.status === "active" ? (
        open === "time" ? (
          <TimeForm agreement={a} onDone={done} />
        ) : open === "invoice" || open === "payment" ? (
          <MoneyForm agreement={a} kind={open} onDone={done} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <RequirePermission perm="equipment.register.edit">
              <Button type="button" variant="outline" onClick={() => setOpen("time")}>
                Record a day's time
              </Button>
            </RequirePermission>
            <RequirePermission perm="cost.record">
              <Button type="button" variant="outline" onClick={() => setOpen("invoice")}>
                Record an invoice
              </Button>
              <Button type="button" variant="outline" onClick={() => setOpen("payment")}>
                Record a payment
              </Button>
            </RequirePermission>
            <RequirePermission perm="equipment.register.edit">
              <EndButton agreement={a} />
            </RequirePermission>
          </div>
        )
      ) : null}
    </div>
  );
}

function ActiveAgreement({ id }: { id: string }) {
  const detail = useHireAgreement(id);
  if (detail.isPending) return <Skeleton className="h-32 w-full" />;
  if (detail.error) return <ErrorState message={problemMessage(detail.error).detail} onRetry={() => void detail.refetch()} />;
  return <AgreementDetail detail={detail.data} />;
}

/**
 * ADD-78: the machine's hire. A machine without an agreement says "Hire not configured"; chargeable
 * time follows the agreement and hire cost stays apart from fuel and running costs.
 */
export function HireSection({ equipment }: { equipment: Equipment }) {
  const list = useHireAgreements({ equipment_id: equipment.id, limit: 20 });
  const [adding, setAdding] = useState(false);
  const agreements = list.data?.items ?? [];
  const current = agreements.find((s) => s.agreement.status === "active") ?? agreements[0];
  return (
    <section aria-label="Hire" className="flex flex-col gap-3">
      <h3 className="flex items-center gap-2 text-base font-medium">
        <HandshakeIcon aria-hidden="true" className="size-5" />
        Hire
      </h3>
      {list.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : list.error ? (
        <ErrorState message={problemMessage(list.error).detail} onRetry={() => void list.refetch()} />
      ) : current && !adding ? (
        <>
          <ActiveAgreement id={current.agreement.id} />
          {current.agreement.status === "ended" ? (
            <RequirePermission perm="equipment.register.edit">
              <Button type="button" variant="outline" className="self-start" onClick={() => setAdding(true)}>
                Record a new hire agreement
              </Button>
            </RequirePermission>
          ) : null}
        </>
      ) : adding ? (
        <AgreementForm equipment={equipment} onDone={() => setAdding(false)} />
      ) : (
        <div className="flex flex-col gap-2 text-sm">
          <p>
            <span className="font-semibold">Hire not configured.</span> If {equipment.code} is rented, record its hire agreement so chargeable time and hire cost can be
            worked out.
          </p>
          <RequirePermission perm="equipment.register.edit">
            <Button type="button" variant="outline" className="self-start" onClick={() => setAdding(true)}>
              Record a hire agreement
            </Button>
          </RequirePermission>
        </div>
      )}
    </section>
  );
}
