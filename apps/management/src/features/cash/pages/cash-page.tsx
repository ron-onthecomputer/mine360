import { zodResolver } from "@hookform/resolvers/zod";
import {
  applyServerErrors,
  problemMessage,
  useCashRequestActionMutation,
  useCashRequests,
  useIdempotentSubmit,
  useSections,
} from "@mine360/api-client";
import { RequirePermission, useMe } from "@mine360/auth";
import { formatHarare, formatMoney } from "@mine360/domain";
import { CASH_REQUEST_STATES, CashDecisionForm, isPositiveMoney, type CashRequest, type CashRequestState } from "@mine360/schemas";
import {
  Badge,
  CashActivityHistory,
  CashApprovalPanel,
  Button,
  cn,
  EmptyState,
  ErrorState,
  fieldAria,
  FormRow,
  HIGHLIGHT_CLASS,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  type Stage,
  StageList,
  STATUS_CHIP_CLASS,
  Textarea,
  toast,
  toneClass,
} from "@mine360/ui";
import { BanknoteIcon, CircleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useSearchParams } from "react-router";
import { BudgetCheckNote, CategoryChip } from "../components/budget-check";
import { CostsPanel, GoldSalesPanel } from "../components/costs-income";
import { ReceiptReview } from "../components/receipt-review";
import { MyCashPanel } from "../components/my-cash";
import { ReturnBalance } from "../components/return-balance";
import { ReviseCashForm } from "../components/revise-cash";
import { ExchangeRatesPanel } from "../components/exchange-rates";
import { DeliveriesPanel } from "../components/deliveries";
import { AmendmentsPanel, ClosuresPanel, ObligationsPanel } from "../components/after-release";
import { pendingAmendment } from "../lib/after-release";

const STATE_LABELS: Record<CashRequestState, string> = {
  requested: "Requested — waiting for executive approval",
  approved: "Approved — waiting for release",
  rejected: "Rejected",
  released: "Released — no receipts yet",
  partially_accounted: "Partly accounted",
  accounted: "Accounted",
  closed: "Closed",
};


type Action = CashDecisionForm["action"];

/**
 * The request's states in order (INV-17), each marked done only when the server recorded that
 * event: request, approval, release, receipts, verification and the returned balance stay distinct.
 */
function cashStages(request: CashRequest): Stage[] {
  // Step names differ from the figure labels above: the amounts are shown once, in the figures.
  const rows: { key: string; label: string; kinds: string[] }[] = [
    { key: "requested", label: "Request made", kinds: ["requested"] },
    { key: "approved", label: request.state === "rejected" ? "Request turned down" : "Approval", kinds: ["approved", "rejected"] },
    { key: "released", label: "Cash released", kinds: ["released"] },
    { key: "receipts", label: "Receipts handed in", kinds: ["receipt_submitted"] },
    { key: "verified", label: "Receipts checked", kinds: ["receipt_verified"] },
    { key: "returned", label: "Change returned", kinds: ["balance_returned", "returned"] },
  ];
  let currentGiven = request.state === "rejected" || request.state === "closed";
  return rows.map((row) => {
    const event = request.events.find((e) => row.kinds.includes(e.kind));
    let status: Stage["status"] = "done";
    if (!event) {
      status = currentGiven ? "pending" : "current";
      currentGiven = true;
    }
    return {
      key: row.key,
      label: row.label,
      detail: event ? `${formatHarare(event.occurred_at)} · ${event.actor_name}` : undefined,
      status,
    };
  });
}
const ACTION_LABEL: Record<Action, string> = { approve: "Approve", reject: "Reject", release: "Record release", "acknowledge-shortfall": "Acknowledge shortfall" };

function ActionForm({ request, action, onDone }: { request: CashRequest; action: Action; onDone: () => void }) {
  const direct = request.fulfilment === "direct_purchase";
  const form = useForm<CashDecisionForm>({ resolver: zodResolver(CashDecisionForm), defaultValues: { action, note: "", reference: "", direct } });
  const mutation = useCashRequestActionMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const { errors, isSubmitting } = form.formState;
  const id = `cash-note-${request.id}`;
  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { note: v.note || undefined, ...(action === "release" && v.reference ? { reference: v.reference } : {}) };
    try {
      await submit.run({ id: request.id, action, body }, (idempotencyKey) =>
        mutation.mutateAsync({ cashRequestId: request.id, action, body, idempotencyKey }),
      );
      toast.success(`${request.purpose}: ${ACTION_LABEL[action].toLowerCase()} saved`);
      onDone();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["note", "reference"] }).message);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate className={panelClass("well", "flex flex-col gap-3")}>
      {action === "release" && direct ? (
        <FormRow id={`${id}-ref`} label={`Payment reference (paid to ${request.supplier ?? "the supplier"})`} error={errors.reference?.message} hint="Bank, mobile-money or cheque reference. Paying does not mean the goods arrived.">
          <Input autoComplete="off" {...fieldAria(`${id}-ref`, errors.reference?.message, true)} {...form.register("reference")} />
        </FormRow>
      ) : null}
      <FormRow id={id} label={action === "reject" ? "Why is it rejected?" : action === "acknowledge-shortfall" ? `Why is ${formatMoney(request.unexplained)} short?` : "Note (optional)"} error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria(id, errors.note?.message)} {...form.register("note")} />
      </FormRow>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {/* INV-23: approvals need the server — disabled offline, "Not saved" + Retry on failure. */}
        <NeedsConnectionButton type="submit" variant={action === "reject" ? "destructive" : "default"} disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : action === "release" && direct ? "Record payment to supplier" : ACTION_LABEL[action]}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

function CashRequestItem({ request, sectionName, highlighted }: { request: CashRequest; sectionName: string; highlighted: boolean }) {
  const me = useMe();
  const [action, setAction] = useState<Action | null>(null);
  const [revising, setRevising] = useState(false);
  const unexplained = isPositiveMoney(request.unexplained);
  const ownRequest = me?.name === request.requested_by_name;
  // ADD-60/61: a second approval must come from a different executive; a blocked request cannot be approved.
  const iApproved = Boolean(me && request.approval?.approvals.some((a) => a.by_id === me.id));
  const blocked = request.approval?.blocked_reason ?? null;
  const pending = pendingAmendment(request);
  const extraToRelease = pending?.status === "approved" && ["released", "partially_accounted", "accounted"].includes(request.state) ? pending : undefined;
  return (
    <li
      id={`cash-${request.id}`}
      aria-label={`Cash request: ${request.purpose}`}
      className={cn(panelClass("card", "flex flex-col gap-3"), highlighted && HIGHLIGHT_CLASS)}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-base font-medium">{request.purpose}</p>
          <p className="text-sm text-muted-foreground">
            {sectionName} · {request.requested_by_name}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CategoryChip request={request} />
          <Badge variant="outline" data-state={request.state} className={STATUS_CHIP_CLASS}>
            {STATE_LABELS[request.state]}
          </Badge>
        </div>
      </div>
      <BudgetCheckNote request={request} />
      <CashApprovalPanel request={request} viewerId={me?.id} />
      {request.fulfilment === "direct_purchase" ? (
        <p className="text-sm">
          <span className="font-semibold">Direct purchase</span>: paid to {request.supplier ?? "the supplier"}
          {request.payment_reference ? `, ref ${request.payment_reference}` : ", not paid yet"}.
        </p>
      ) : null}
      <DeliveriesPanel request={request} />
      {/* additions.md §L (CQ-82): what will not arrive, what the supplier owes, and changes after release. */}
      <ClosuresPanel request={request} />
      <ObligationsPanel request={request} />
      <AmendmentsPanel request={request} />
      {/* INV-17: request, release, verified receipts, returned and unexplained are distinct figures. */}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-5">
        {(
          [
            ["Requested", request.amount],
            ["Released", request.released],
            ["Receipts verified", request.verified],
            ["Returned", request.returned],
          ] as const
        ).map(([label, money]) => (
          <div key={label} className="flex flex-col">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-semibold tabular-nums">{formatMoney(money)}</dd>
          </div>
        ))}
        <div className={cn("flex flex-col", unexplained && cn(toneClass("danger"), "px-1"))}>
          <dt className="font-semibold">Unexplained</dt>
          <dd className="flex items-center gap-1 font-bold tabular-nums">
            {unexplained ? <CircleAlertIcon aria-hidden="true" className="size-4" /> : null}
            {formatMoney(request.unexplained)}
          </dd>
        </div>
      </dl>
      <StageList label={`Progress of ${request.purpose}`} stages={cashStages(request)} className={panelClass("well", "p-4")} />
      {request.receipts.length > 0 ? (
        <ul aria-label="Receipts" className="flex flex-col gap-2">
          {request.receipts.map((r) => (
            <ReceiptReview key={r.id} receipt={r} request={request} />
          ))}
        </ul>
      ) : null}
      <CashActivityHistory request={request} />
      {revising ? (
        <ReviseCashForm request={request} onDone={() => setRevising(false)} />
      ) : action ? (
        <ActionForm request={request} action={action} onDone={() => setAction(null)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {request.state === "requested" ? (
            <RequirePermission perm="cash.approve">
              {/* ADD-39: only cash over (or without) an approved budget waits here, for the Boss. */}
              {ownRequest ? (
                <p className="text-sm text-muted-foreground">You made this request: someone else approves it.</p>
              ) : iApproved ? (
                <p className="text-sm text-muted-foreground">You approved this version: a different executive gives the second approval.</p>
              ) : blocked ? (
                <p className="text-sm text-muted-foreground">Cannot be approved until the ZWG rate is recorded.</p>
              ) : (
                <>
                  <NeedsConnectionButton onClick={() => setAction("approve")}>Approve</NeedsConnectionButton>
                  <NeedsConnectionButton variant="outline" onClick={() => setAction("reject")}>
                    Reject
                  </NeedsConnectionButton>
                </>
              )}
            </RequirePermission>
          ) : null}
          {request.state === "requested" || request.state === "approved" ? (
            <RequirePermission perm="cash.request">
              {/* ADD-63: a change before release makes a new version that needs fresh approval. */}
              <NeedsConnectionButton variant="outline" onClick={() => setRevising(true)}>
                Change request
              </NeedsConnectionButton>
            </RequirePermission>
          ) : null}
          {request.state === "approved" ? (
            <RequirePermission perm="cash.release">
              <NeedsConnectionButton onClick={() => setAction("release")}>
                {request.fulfilment === "direct_purchase" ? "Record payment to supplier" : "Record release"}
              </NeedsConnectionButton>
            </RequirePermission>
          ) : null}
          {extraToRelease ? (
            <RequirePermission perm="cash.release">
              {/* additions.md §L: the approved extra of a change after release. */}
              <NeedsConnectionButton onClick={() => setAction("release")}>Release the extra {formatMoney(extraToRelease.extra)}</NeedsConnectionButton>
            </RequirePermission>
          ) : null}
          {unexplained && (request.state === "released" || request.state === "partially_accounted") ? (
            <>
              <RequirePermission perm="cash.release">
                <ReturnBalance request={request} />
              </RequirePermission>
              {/* ADD-06: closes the request; the shortfall stays visible (INV-17). */}
              {!ownRequest && !request.receipts.some((r) => r.status === "submitted") ? (
                <RequirePermission perm="receipt.verify">
                  <NeedsConnectionButton variant="outline" onClick={() => setAction("acknowledge-shortfall")}>
                    Acknowledge shortfall of {formatMoney(request.unexplained)}
                  </NeedsConnectionButton>
                </RequirePermission>
              ) : null}
            </>
          ) : null}
        </div>
      )}
    </li>
  );
}

/**
 * Cash (INV-17): every request with its approval, release, receipts, verification and returned
 * balance as separate states; the unexplained balance is always shown, highlighted when > 0.
 */
export function CashPage() {
  const [params, setParams] = useSearchParams();
  const stateParam = params.get("state");
  const state = (CASH_REQUEST_STATES as readonly string[]).includes(stateParam ?? "") ? (stateParam as CashRequestState) : undefined;
  const filter = params.get("filter");
  const unexplainedOnly = filter === "unexplained";
  // ADD-65: deliveries on site that a Site manager has not checked yet (the dashboard count opens this).
  const awaitingReceipt = filter === "awaiting_receipt";
  const focus = params.get("request");
  const list = useCashRequests({ state, limit: 200 });
  const sections = useSections();
  const sectionName = (id: string) => sections.data?.items.find((s) => s.id === id)?.name ?? id;
  const items = (list.data?.items ?? [])
    .filter((c) => !unexplainedOnly || isPositiveMoney(c.unexplained))
    .filter((c) => !awaitingReceipt || c.delivery_status === "awaiting_receipt");

  useEffect(() => {
    if (!focus || !list.data) return;
    document.getElementById(`cash-${focus}`)?.scrollIntoView?.({ block: "center" });
  }, [focus, list.data]);

  const setFilter = (value: string) => {
    if (value === "unexplained" || value === "awaiting_receipt") setParams({ filter: value }, { replace: true });
    else setParams(value ? { state: value } : {}, { replace: true });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Cash"
      />
      <RequirePermission perm={["cash.request", "receipt.upload"]}>
        <MyCashPanel />
      </RequirePermission>
      <ExchangeRatesPanel />
      <div className="flex flex-col gap-1">
        <label htmlFor="cash-filter" className="text-sm font-semibold">
          Show
        </label>
        <NativeSelect id="cash-filter" className="w-80" value={unexplainedOnly || awaitingReceipt ? (filter ?? "") : (state ?? "")} onChange={(e) => setFilter(e.target.value)}>
          <NativeSelectOption value="">All requests</NativeSelectOption>
          <NativeSelectOption value="unexplained">With an unexplained balance</NativeSelectOption>
          <NativeSelectOption value="awaiting_receipt">Delivered, waiting for receipt</NativeSelectOption>
          {CASH_REQUEST_STATES.map((s) => (
            <NativeSelectOption key={s} value={s}>
              {STATE_LABELS[s]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {list.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading cash requests" />
      ) : list.error ? (
        <ErrorState title={problemMessage(list.error).title} message={problemMessage(list.error).detail} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={BanknoteIcon} title="No cash requests match" />
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2" aria-label="Cash requests">
          {items.map((c) => (
            <CashRequestItem key={c.id} request={c} sectionName={sectionName(c.section_id)} highlighted={c.id === focus} />
          ))}
        </ul>
      )}
      <RequirePermission perm={["report.view", "cost.record"]}>
        <section id="costs" aria-labelledby="costs-title" className="flex flex-col gap-3">
          <h2 id="costs-title" className="text-lg font-medium">
            Daily project costs
          </h2>
          <p className="text-sm text-muted-foreground">Hire, running costs, fuel bought, wages and other costs. A wrong entry is corrected, never edited.</p>
          <CostsPanel />
        </section>
        <section id="income" aria-labelledby="income-title" className="flex flex-col gap-3">
          <h2 id="income-title" className="text-lg font-medium">
            Gold sold
          </h2>
          <GoldSalesPanel />
        </section>
      </RequirePermission>
    </div>
  );
}
