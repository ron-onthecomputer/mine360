import { zodResolver } from "@hookform/resolvers/zod";
import {
  useActionSubmit,
  useAmendCashRequestMutation,
  useProposeClosureMutation,
  useRaiseObligationMutation,
  useSettleObligationMutation,
} from "@mine360/api-client";
import { RequirePermission, usePermission } from "@mine360/auth";
import { formatHarare, formatMoney } from "@mine360/domain";
import {
  AmendCashForm,
  OBLIGATION_KINDS,
  ProposeClosureForm,
  RaiseObligationForm,
  SettleObligationForm,
  type CashAmendment,
  type CashRequest,
  type ObligationKind,
  type SupplierObligation,
} from "@mine360/schemas";
import { Badge, Button, Checkbox, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, panelClass, SaveStateIndicator, Textarea, toast } from "@mine360/ui";
import { CircleCheckIcon, CircleDashedIcon, HandCoinsIcon, PackageXIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { pendingAmendment } from "../lib/after-release";
import { Controller, useForm, useWatch } from "react-hook-form";

/* additions.md §L (CQ-82): what happens to a request after its money is out. The server decides every
   rule; these forms only collect the facts and map its errors back to the fields. */

const RELEASED = ["released", "partially_accounted", "accounted"];
const KIND: Record<ObligationKind, string> = { replacement: "Replacement goods", refund: "Refund", credit: "Credit note" };
const AMENDMENT_STATUS: Record<CashAmendment["status"], { label: string; variant: "warning" | "info" | "success" | "destructive" }> = {
  requested: { label: "Waiting for approval", variant: "warning" },
  approved: { label: "Approved: the cashier releases the extra", variant: "info" },
  rejected: { label: "Rejected", variant: "destructive" },
  released: { label: "Extra released", variant: "success" },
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

const qty = (n: number) => String(Number(n.toFixed(3)));
const itemName = (request: CashRequest, index: number) => request.lines?.[index]?.description ?? `Item ${index + 1}`;

function AmendForm({ request, onDone }: { request: CashRequest; onDone: () => void }) {
  const form = useForm<AmendCashForm>({ resolver: zodResolver(AmendCashForm), defaultValues: { extra: "", reason: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useAmendCashRequestMutation();
  const action = useActionSubmit({ setError: form.setError, fields: [], mapField: (f) => (f.startsWith("extra") ? "extra" : f) });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { reason: v.reason.trim(), extra: { amount: v.extra, currency: request.amount.currency } };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ cashRequestId: request.id, body, idempotencyKey }));
    if (saved) {
      const a = saved.amendments?.at(-1);
      toast.success(a?.status === "approved" ? "Within the budget: approved at once. The cashier releases the extra." : "Change sent for approval at the new total's level.");
      onDone();
    }
  });
  const id = `amend-${request.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`Ask for more money for ${request.purpose}`} className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <p className="text-sm">
        The {formatMoney(request.released)} already released stays as it is. The extra is approved at the level of the new total before the cashier releases it.
      </p>
      <FormRow id={`${id}-extra`} label={`Extra needed (${request.amount.currency})`} error={errors.extra?.message}>
        <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${id}-extra`, errors.extra?.message, true)} {...form.register("extra")} />
      </FormRow>
      <FormRow id={`${id}-reason`} label="Why is more needed?" error={errors.reason?.message}>
        <Textarea rows={2} {...fieldAria(`${id}-reason`, errors.reason?.message, true)} {...form.register("reason")} />
      </FormRow>
      <Buttons label="Ask for the extra" state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone} busy={isSubmitting} />
    </form>
  );
}

/** Changes after release, each linked to the request with its extra, new total and approvals. */
export function AmendmentsPanel({ request }: { request: CashRequest }) {
  const [asking, setAsking] = useState(false);
  const amendments = request.amendments ?? [];
  const canAsk = RELEASED.includes(request.state) && !pendingAmendment(request);
  if (amendments.length === 0 && !canAsk) return null;
  return (
    <section aria-label="Changes after release" className="flex flex-col gap-2 text-sm">
      {amendments.length > 0 ? (
        <ol className="flex flex-col gap-2">
          {amendments.map((a) => {
            const status = AMENDMENT_STATUS[a.status];
            return (
              <li key={a.id} className={panelClass("well", "flex flex-col gap-1 p-3")} data-amendment={a.id}>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">
                    Change {a.version}: +{formatMoney(a.extra)} → new total {formatMoney(a.new_total)}
                  </span>
                  <Badge variant={status.variant} data-status={a.status}>
                    {status.label}
                  </Badge>
                </span>
                <span>
                  “{a.reason}” — {a.requested_by_name}, {formatHarare(a.requested_at)}
                </span>
                <span className="text-muted-foreground">
                  {a.within_budget
                    ? "Within the request's budget line: approved by the System."
                    : `${a.approvals_required === 2 ? "Two different executives" : "One executive"} (new total ${a.total_usd ? formatMoney(a.total_usd) : "in ZWG, no rate"})${a.approvals.length ? ` · approved by ${a.approvals.map((x) => x.by_name).join(", ")}` : ""}`}
                  {a.decided_by_name && a.status === "rejected" ? ` · rejected by ${a.decided_by_name}${a.decision_note ? `: “${a.decision_note}”` : ""}` : ""}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}
      {asking ? (
        <AmendForm request={request} onDone={() => setAsking(false)} />
      ) : canAsk ? (
        <RequirePermission perm="cash.request">
          <NeedsConnectionButton variant="outline" className="self-start" onClick={() => setAsking(true)}>
            Ask for more money (change after release)
          </NeedsConnectionButton>
        </RequirePermission>
      ) : null}
    </section>
  );
}

/** What is still outstanding per item: ordered − accepted − closed already. */
function outstanding(request: CashRequest) {
  const closed = new Map<number, number>();
  for (const c of request.closures ?? []) if (c.status === "approved") for (const l of c.lines) closed.set(l.line_index, (closed.get(l.line_index) ?? 0) + l.quantity);
  return (request.lines ?? []).flatMap((line, index) => {
    if (!line.quantity) return [];
    const accepted = (request.deliveries ?? []).flatMap((d) => d.received?.lines ?? []).filter((l) => l.line_index === index).reduce((s, l) => s + l.accepted, 0);
    const left = line.quantity - accepted - (closed.get(index) ?? 0);
    return left > 1e-9 ? [{ index, left: Number(left.toFixed(3)) }] : [];
  });
}

function ClosureForm({ request, onDone }: { request: CashRequest; onDone: () => void }) {
  const open = outstanding(request);
  const form = useForm<ProposeClosureForm>({ resolver: zodResolver(ProposeClosureForm), defaultValues: { lines: open.map((o) => ({ line_index: o.index, outstanding: o.left, quantity: "" })), reason: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useProposeClosureMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["reason"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { lines: v.lines.filter((l) => l.quantity && Number(l.quantity) > 0).map((l) => ({ line_index: l.line_index, quantity: Number(l.quantity) })), reason: v.reason.trim() };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ cashRequestId: request.id, body, idempotencyKey }))) {
      toast.success("Closure proposed: an executive approves the financial closure.");
      onDone();
    }
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`Close what will not arrive for ${request.purpose}`} className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <p className="text-sm">What has arrived stays as recorded. An executive approves closing the rest.</p>
      {open.map((o, i) => {
        const id = `close-${request.id}-${o.index}`;
        const e = errors.lines?.[i]?.quantity?.message;
        return (
          <FormRow key={o.index} id={id} label={`${itemName(request, o.index)}: will not arrive (${qty(o.left)} outstanding)`} error={e}>
            <Input inputMode="decimal" autoComplete="off" {...fieldAria(id, e)} {...form.register(`lines.${i}.quantity`)} />
          </FormRow>
        );
      })}
      {errors.lines?.message || errors.lines?.root?.message ? <p className="text-sm text-destructive">{errors.lines?.message ?? errors.lines?.root?.message}</p> : null}
      <FormRow id={`close-${request.id}-reason`} label="Why will it not arrive?" error={errors.reason?.message}>
        <Textarea rows={2} {...fieldAria(`close-${request.id}-reason`, errors.reason?.message, true)} {...form.register("reason")} />
      </FormRow>
      <Buttons label="Propose closing it" state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone} busy={isSubmitting} />
    </form>
  );
}

/** Goods that will never arrive: the Site manager proposes, an executive approves the financial closure. */
export function ClosuresPanel({ request }: { request: CashRequest }) {
  const [proposing, setProposing] = useState(false);
  const closures = request.closures ?? [];
  const canPropose = !["requested", "rejected"].includes(request.state) && outstanding(request).length > 0 && !closures.some((c) => c.status === "proposed");
  if (closures.length === 0 && !canPropose) return null;
  return (
    <section aria-label="Closing what will not arrive" className="flex flex-col gap-2 text-sm">
      {closures.map((c) => (
        <p key={c.id} className="flex items-start gap-1" data-closure={c.id}>
          <PackageXIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            Close {c.lines.map((l) => `${qty(l.quantity)} × ${itemName(request, l.line_index)}`).join(", ")}
            {c.value ? ` (worth ${formatMoney(c.value)})` : ""}: “{c.reason}” — proposed by {c.proposed_by_name}.{" "}
            <span className="font-semibold">
              {c.status === "proposed" ? "Waiting for an executive." : c.status === "approved" ? `Approved by ${c.decided_by_name ?? "an executive"}.` : `Rejected by ${c.decided_by_name ?? "an executive"}${c.decision_note ? `: “${c.decision_note}”` : ""}.`}
            </span>
          </span>
        </p>
      ))}
      {proposing ? (
        <ClosureForm request={request} onDone={() => setProposing(false)} />
      ) : canPropose ? (
        <RequirePermission perm="delivery.receive">
          <NeedsConnectionButton variant="outline" className="self-start" onClick={() => setProposing(true)}>
            Close what will not arrive
          </NeedsConnectionButton>
        </RequirePermission>
      ) : null}
    </section>
  );
}

function RaiseForm({ request, onDone }: { request: CashRequest; onDone: () => void }) {
  const form = useForm<RaiseObligationForm>({ resolver: zodResolver(RaiseObligationForm), defaultValues: { kind: "replacement", line_index: "", quantity: "", amount: "", reason: "" } });
  const { errors, isSubmitting } = form.formState;
  const kind = useWatch({ control: form.control, name: "kind" });
  const mutation = useRaiseObligationMutation();
  const action = useActionSubmit({ setError: form.setError, fields: [], mapField: (f) => (f.startsWith("amount") ? "amount" : f) });
  const onSubmit = form.handleSubmit(async (v) => {
    const body =
      v.kind === "replacement"
        ? { kind: v.kind, reason: v.reason.trim(), line_index: Number(v.line_index), quantity: Number(v.quantity) }
        : { kind: v.kind, reason: v.reason.trim(), amount: { amount: v.amount, currency: request.amount.currency } };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ cashRequestId: request.id, body, idempotencyKey }))) {
      toast.success("Recorded: it stays open until the supplier settles it.");
      onDone();
    }
  });
  const id = `owe-${request.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`What the supplier owes on ${request.purpose}`} className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormRow id={`${id}-kind`} label="The supplier owes" error={errors.kind?.message}>
          <NativeSelect className="w-full" {...fieldAria(`${id}-kind`, errors.kind?.message, true)} {...form.register("kind")}>
            {OBLIGATION_KINDS.map((k) => (
              <NativeSelectOption key={k} value={k}>
                {KIND[k]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        {kind === "replacement" ? (
          <>
            <FormRow id={`${id}-item`} label="Item" error={errors.line_index?.message}>
              <NativeSelect className="w-full" {...fieldAria(`${id}-item`, errors.line_index?.message, true)} {...form.register("line_index")}>
                <NativeSelectOption value="">Choose…</NativeSelectOption>
                {(request.lines ?? []).map((l, i) => (
                  <NativeSelectOption key={i} value={String(i)}>
                    {l.description}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </FormRow>
            <FormRow id={`${id}-qty`} label="How many" error={errors.quantity?.message}>
              <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${id}-qty`, errors.quantity?.message, true)} {...form.register("quantity")} />
            </FormRow>
          </>
        ) : (
          <FormRow id={`${id}-amount`} label={`Amount owed (${request.amount.currency})`} error={errors.amount?.message}>
            <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${id}-amount`, errors.amount?.message, true)} {...form.register("amount")} />
          </FormRow>
        )}
      </div>
      <FormRow id={`${id}-reason`} label="Why" error={errors.reason?.message}>
        <Textarea rows={2} {...fieldAria(`${id}-reason`, errors.reason?.message, true)} {...form.register("reason")} />
      </FormRow>
      <Buttons label="Record what is owed" state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone} busy={isSubmitting} />
    </form>
  );
}

function SettleForm({ obligation, onDone }: { obligation: SupplierObligation; onDone: () => void }) {
  const replacement = obligation.kind === "replacement";
  const form = useForm<SettleObligationForm>({
    resolver: zodResolver(SettleObligationForm),
    defaultValues: { settlement: replacement ? "replaced" : obligation.kind === "credit" ? "credited" : "refunded", reference: "", into_site_cash: false, note: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const settlement = useWatch({ control: form.control, name: "settlement" });
  const mutation = useSettleObligationMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["settlement", "reference", "note"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { settlement: v.settlement, ...(v.reference ? { reference: v.reference } : {}), ...(v.note ? { note: v.note } : {}), into_site_cash: v.settlement === "refunded" && v.into_site_cash };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ obligationId: obligation.id, body, idempotencyKey }))) {
      toast.success("Settled");
      onDone();
    }
  });
  const id = `settle-${obligation.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`Settle: ${KIND[obligation.kind]}`} className={panelClass("well", "flex flex-col gap-3 p-3")}>
      {replacement ? null : (
        <FormRow id={`${id}-how`} label="Settled as" error={errors.settlement?.message}>
          <NativeSelect className="w-full" {...fieldAria(`${id}-how`, errors.settlement?.message, true)} {...form.register("settlement")}>
            <NativeSelectOption value="refunded">Refunded</NativeSelectOption>
            <NativeSelectOption value="credited">Credit note received</NativeSelectOption>
          </NativeSelect>
        </FormRow>
      )}
      <FormRow id={`${id}-ref`} label="Reference (credit note, transfer or receipt)" error={errors.reference?.message}>
        <Input autoComplete="off" {...fieldAria(`${id}-ref`, errors.reference?.message)} {...form.register("reference")} />
      </FormRow>
      {settlement === "refunded" ? (
        <Controller
          control={form.control}
          name="into_site_cash"
          render={({ field }) => (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} />
              Handed to the cashier in cash (adds to site cash)
            </label>
          )}
        />
      ) : null}
      <FormRow id={`${id}-note`} label="Note (optional)" error={errors.note?.message}>
        <Input autoComplete="off" {...fieldAria(`${id}-note`, errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <Buttons label={replacement ? "Replacement received" : "Record it settled"} state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone} busy={isSubmitting} />
    </form>
  );
}

function ObligationRow({ obligation, children }: { obligation: SupplierObligation; children?: ReactNode }) {
  const open = obligation.status === "open";
  const Icon = open ? CircleDashedIcon : CircleCheckIcon;
  return (
    <li className="flex flex-col gap-1" data-obligation={obligation.id}>
      <span className="flex items-start gap-1">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          <span className="font-semibold">{KIND[obligation.kind]}</span>
          {obligation.item ? ` of ${obligation.quantity ?? ""} × ${obligation.item}` : ""}
          {obligation.amount ? ` of ${formatMoney(obligation.amount)}` : ""} from {obligation.supplier ?? "the supplier"}: “{obligation.reason}” — {obligation.raised_by_name}.{" "}
          <span className="font-semibold">
            {open
              ? "Still owed."
              : obligation.status === "waived"
                ? `Waived by ${obligation.settled_by_name ?? "an executive"}: “${obligation.settlement_note ?? ""}”.`
                : `Settled (${obligation.settlement}) by ${obligation.settled_by_name ?? "—"}${obligation.settlement_reference ? `, ref ${obligation.settlement_reference}` : ""}${obligation.into_site_cash ? ", into site cash" : ""}.`}
          </span>
        </span>
      </span>
      {children}
    </li>
  );
}

/** What suppliers owe on this request: open until settled by the right person, or waived by an executive. */
export function ObligationsPanel({ request }: { request: CashRequest }) {
  const [raising, setRaising] = useState(false);
  const [settling, setSettling] = useState<string | null>(null);
  const canReceive = usePermission("delivery.receive");
  const canCash = usePermission("cash.release");
  const obligations = request.obligations ?? [];
  const canRaise = !["requested", "rejected"].includes(request.state);
  if (obligations.length === 0 && !(canRaise && canReceive)) return null;
  return (
    <section aria-label="What the supplier owes" className="flex flex-col gap-2 text-sm">
      {obligations.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {obligations.map((o) => {
            const mayAct = o.status === "open" && (o.kind === "replacement" ? canReceive : canCash);
            return (
              <ObligationRow key={o.id} obligation={o}>
                {settling === o.id ? (
                  <SettleForm obligation={o} onDone={() => setSettling(null)} />
                ) : mayAct ? (
                  <NeedsConnectionButton size="sm" variant="outline" className="self-start" onClick={() => setSettling(o.id)}>
                    {o.kind === "replacement" ? "Replacement received" : "Record refund or credit"}
                  </NeedsConnectionButton>
                ) : null}
              </ObligationRow>
            );
          })}
        </ul>
      ) : null}
      {raising ? (
        <RaiseForm request={request} onDone={() => setRaising(false)} />
      ) : canRaise ? (
        <RequirePermission perm="delivery.receive">
          <NeedsConnectionButton variant="outline" className="self-start" onClick={() => setRaising(true)}>
            <HandCoinsIcon aria-hidden="true" />
            The supplier owes us…
          </NeedsConnectionButton>
        </RequirePermission>
      ) : null}
    </section>
  );
}
