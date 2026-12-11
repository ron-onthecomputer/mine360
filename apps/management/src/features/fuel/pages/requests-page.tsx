import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, problemMessage, useDecideFuelRequestMutation, useFuelRequests, useIdempotentSubmit, useSections } from "@mine360/api-client";
import { hasPermission, RequirePermission, useMe } from "@mine360/auth";
import { formatHarare, formatQty, FUEL_REQUEST_STATE_LABELS } from "@mine360/domain";
import { FuelRequestDecisionForm, FUEL_REQUEST_STATES, type FuelRequest, type FuelRequestState } from "@mine360/schemas";
import {
  AssumptionsButton,
  Button,
  EmptyState,
  ErrorState,
  EstimateBadge,
  fieldAria,
  FormRow,
  FuelMoneyCheckNote,
  FuelRequestStateBadge,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  Textarea,
  toast,
} from "@mine360/ui";
import { FuelIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useSearchParams } from "react-router";
import { useTodayShift } from "../../shared/hooks/use-today-shift";
import { FuelPlanCheckNote } from "../components/fuel-plan-check";
import { NewFuelRequestForm, ReceivedForm } from "../components/fuel-request-forms";

function DecisionForm({ request, decision, onDone }: { request: FuelRequest; decision: "approve" | "reject"; onDone: () => void }) {
  const form = useForm<FuelRequestDecisionForm>({ resolver: zodResolver(FuelRequestDecisionForm), defaultValues: { decision, note: "" } });
  const mutation = useDecideFuelRequestMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const { errors, isSubmitting } = form.formState;
  const id = `fuel-decision-${request.id}`;
  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { note: v.note || undefined };
    try {
      await submit.run({ id: request.id, decision, body }, (idempotencyKey) =>
        mutation.mutateAsync({ fuelRequestId: request.id, action: decision, body, idempotencyKey }),
      );
      toast.success(`${request.equipment.code}: ${decision === "approve" ? "approved" : "rejected"}`);
      onDone();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["note"] }).message);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate className={panelClass("well", "flex flex-col gap-3")} aria-label={`${decision === "approve" ? "Approve" : "Reject"} fuel for ${request.equipment.code}`}>
      <FormRow id={id} label={decision === "approve" ? "Note for the Fuel Controller (optional)" : "Why is it rejected?"} error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria(id, errors.note?.message)} {...form.register("note")} />
      </FormRow>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" variant={decision === "reject" ? "destructive" : "default"} disabled={isSubmitting}>
          {submit.state === "failed" ? "Retry" : decision === "approve" ? "Approve request" : "Reject request"}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

function RequestCard({ request, sectionName }: { request: FuelRequest; sectionName: (id: string) => string }) {
  const me = useMe();
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const [confirming, setConfirming] = useState(false);
  // As INV-21: another manager decides my own request (the server refuses it too).
  const mine = request.requested_by_name === me?.name;
  return (
    <li className={panelClass("card", "flex flex-col gap-2")} aria-label={`Fuel request: ${request.equipment.code}, ${request.litres_requested} L`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-medium">{request.equipment.code}</span>
        <span className="tabular font-semibold">{formatQty(request.litres_requested, "L")} requested</span>
        <FuelRequestStateBadge state={request.state} />
        {request.low_fuel ? (
          <span className="inline-flex items-center gap-1 text-sm font-semibold text-destructive">
            <TriangleAlertIcon aria-hidden="true" className="size-4" /> Low fuel reported
          </span>
        ) : null}
      </div>
      <p>{request.reason}</p>
      <FuelPlanCheckNote request={request} />
      <FuelMoneyCheckNote request={request} />
      <p className="text-sm text-muted-foreground">
        {sectionName(request.section_id)} · requested by {request.requested_by_name} at {formatHarare(request.requested_at)}
        {request.decided_by_name ? ` · ${request.state === "rejected" ? "rejected" : "approved"} by ${request.decided_by_name}` : ""}
        {request.decision_note ? ` — "${request.decision_note}"` : ""}
      </p>
      {request.received ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            Received <span className="tabular font-semibold">{formatQty(request.received.litres, "L")}</span> at {formatHarare(request.received.received_at)} (confirmed by{" "}
            {request.received.confirmed_by_name})
          </span>
          {request.received.lasts_until_at ? (
            <span className="inline-flex items-center gap-1">
              <EstimateBadge kind="expected" /> lasts until ~{formatHarare(request.received.lasts_until_at, "time")}
              <AssumptionsButton label={`how long the ${request.equipment.code} fuel lasts`} assumptions={request.received.lasts_assumptions} />
            </span>
          ) : null}
        </div>
      ) : null}
      {request.state === "approved" ? (
        <RequirePermission perm="fuel.issue">
          <p className="text-sm">
            Approved. The issue is recorded in the{" "}
            <Link to="/fuel/ledger" className="font-semibold underline underline-offset-4">
              diesel ledger
            </Link>{" "}
            by the Fuel Controller (or a Site manager).
          </p>
        </RequirePermission>
      ) : null}
      {request.state === "approved" && !request.received ? (
        <RequirePermission perm="fuel.request">
          {confirming ? (
            <ReceivedForm request={request} onDone={() => setConfirming(false)} />
          ) : (
            <NeedsConnectionButton size="lg" className="self-start" onClick={() => setConfirming(true)}>
              Confirm fuel received
            </NeedsConnectionButton>
          )}
        </RequirePermission>
      ) : null}
      {request.state === "requested" && mine && hasPermission(me, "fuel.request.decide") ? (
        <p className="text-sm text-muted-foreground">You asked for this fuel: another manager decides it.</p>
      ) : null}
      {request.state === "requested" && !mine ? (
        // INV-20, ADD-58: only the Boss (fuel.request.decide) decides fuel beyond the plan; the server checks again.
        <RequirePermission perm="fuel.request.decide">
          {deciding ? (
            <DecisionForm request={request} decision={deciding} onDone={() => setDeciding(null)} />
          ) : (
            <div className="flex flex-wrap gap-2">
              <NeedsConnectionButton onClick={() => setDeciding("approve")}>Approve</NeedsConnectionButton>
              <NeedsConnectionButton variant="outline" onClick={() => setDeciding("reject")}>
                Reject
              </NeedsConnectionButton>
            </div>
          )}
        </RequirePermission>
      ) : null}
    </li>
  );
}

/**
 * Fuel requests (SCP-10, ADD-37). A Site manager asks for fuel, another approves or rejects it, the
 * Fuel Controller records the issue in the ledger, and the requester confirms what was received.
 * A request is never a ledger line (INV-18). Fuel plans replace this flow after review (addons-4.md E1).
 */
export function FuelRequestsPage() {
  const { shift, mySectionIds, sectionName: shiftSectionName, isPending } = useTodayShift();
  const [params, setParams] = useSearchParams();
  const stateParam = params.get("state");
  const state = (FUEL_REQUEST_STATES as readonly string[]).includes(stateParam ?? "") ? (stateParam as FuelRequestState) : undefined;
  const requests = useFuelRequests({ state, limit: 100 });
  const sections = useSections();
  const sectionName = (id: string) => sections.data?.items.find((s) => s.id === id)?.name ?? id;

  return (
    <div className="flex flex-col gap-4">
      <RequirePermission perm="fuel.request">
        {isPending ? <Skeleton className="h-64 w-full" /> : <NewFuelRequestForm sectionIds={mySectionIds} sectionName={shiftSectionName} shiftId={shift?.id ?? null} />}
      </RequirePermission>
      <div className="flex flex-col gap-1">
        <label htmlFor="fuel-request-state" className="text-sm font-semibold">
          Show
        </label>
        <NativeSelect
          id="fuel-request-state"
          className="w-72"
          value={state ?? ""}
          onChange={(e) => setParams(e.target.value ? { state: e.target.value } : {}, { replace: true })}
        >
          <NativeSelectOption value="">All requests</NativeSelectOption>
          {FUEL_REQUEST_STATES.map((s) => (
            <NativeSelectOption key={s} value={s}>
              {FUEL_REQUEST_STATE_LABELS[s]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {requests.isPending ? (
        <Skeleton className="h-40 w-full" aria-label="Loading fuel requests" />
      ) : requests.error ? (
        <ErrorState title={problemMessage(requests.error).title} message={problemMessage(requests.error).detail} onRetry={() => void requests.refetch()} />
      ) : requests.data.items.length === 0 ? (
        <EmptyState icon={FuelIcon} title="No fuel requests" description="Fuel requests appear here for approval." />
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Fuel requests">
          {requests.data.items.map((r) => (
            <RequestCard key={r.id} request={r} sectionName={sectionName} />
          ))}
        </ul>
      )}
    </div>
  );
}
