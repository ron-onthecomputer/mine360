import { zodResolver } from "@hookform/resolvers/zod";
import {
  applyServerErrors,
  problemMessage,
  useConfirmFuelReceivedMutation,
  useCreateFuelRequestMutation,
  useDeployments,
  useEquipmentList,
  useFuelRequests,
  useIdempotentSubmit,
} from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare, formatQty, harareLocalToIso, harareNowLocal } from "@mine360/domain";
import {
  FuelReceivedForm,
  FuelRequestForm,
  type CreateFuelRequestRequest,
  type FuelReceivedFormValues,
  type FuelRequest,
  type FuelRequestFormValues,
} from "@mine360/schemas";
import {
  AssumptionsButton,
  Button,
  Checkbox,
  EmptyState,
  ErrorState,
  EstimateBadge,
  fieldAria,
  FormRow,
  FuelRequestStateBadge,
  Input,
  Label,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  Textarea,
  toast,
} from "@mine360/ui";
import { FuelIcon, InfoIcon } from "lucide-react";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { useTodayShift } from "../../shared/use-today-shift";

const ACTIVE = ["released", "departed", "working", "paused", "finished"];

function NewFuelRequestForm({ sectionIds, sectionName, shiftId }: { sectionIds: string[]; sectionName: (id: string) => string; shiftId: string | null }) {
  const machines = useEquipmentList({ limit: 200 });
  const deployments = useDeployments({ shift_id: shiftId ?? undefined, limit: 200 }, { enabled: Boolean(shiftId) });
  const form = useForm<FuelRequestForm, unknown, FuelRequestFormValues>({
    resolver: zodResolver(FuelRequestForm),
    defaultValues: { section_id: sectionIds[0] ?? "", equipment_id: "", deployment_id: "", litres: Number.NaN, reason: "", low_fuel: false },
  });
  const { errors, isSubmitting } = form.formState;
  const sectionId = useWatch({ control: form.control, name: "section_id" });
  const equipmentId = useWatch({ control: form.control, name: "equipment_id" });
  const mutation = useCreateFuelRequestMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const active = (deployments.data?.items ?? []).filter((d) => d.section_id === sectionId && ACTIVE.includes(d.status));
  const options = (machines.data?.items ?? []).filter(
    (m) => active.some((d) => d.primary_equipment.id === m.id || d.support_equipment.some((s) => s.id === m.id)) || m.status === "available",
  );
  const machine = machines.data?.items.find((m) => m.id === equipmentId);

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const deployment = active.find((d) => d.primary_equipment.id === v.equipment_id);
    const body: CreateFuelRequestRequest = {
      section_id: v.section_id,
      equipment_id: v.equipment_id,
      litres: v.litres,
      reason: v.reason,
      low_fuel: v.low_fuel,
      ...(deployment ? { deployment_id: deployment.id } : {}),
    };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success("Fuel request sent to the Project Manager");
      submit.reset();
      form.reset({ section_id: v.section_id, equipment_id: "", deployment_id: "", litres: Number.NaN, reason: "", low_fuel: false });
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["section_id", "equipment_id", "litres", "reason"] }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className={panelClass("card", "flex flex-col gap-4")} aria-label="Request fuel">
      {sectionIds.length > 1 ? (
        <FormRow id="fuel-section" label="Section" error={errors.section_id?.message}>
          <NativeSelect className="w-full" {...fieldAria("fuel-section", errors.section_id?.message)} {...form.register("section_id")}>
            {sectionIds.map((id) => (
              <NativeSelectOption key={id} value={id}>
                {sectionName(id)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
      ) : null}
      <FormRow id="fuel-machine" label="Machine" error={errors.equipment_id?.message} hint={machine ? `Tank ${formatQty(machine.tank_capacity_l, "L")}` : undefined}>
        <NativeSelect className="w-full" {...fieldAria("fuel-machine", errors.equipment_id?.message, !!machine)} {...form.register("equipment_id")}>
          <NativeSelectOption value="">Choose…</NativeSelectOption>
          {options.map((m) => (
            <NativeSelectOption key={m.id} value={m.id}>
              {m.code}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      <FormRow id="fuel-litres" label="Litres needed (L)" error={errors.litres?.message}>
        <Input type="number" step="any" min={0} inputMode="decimal" {...fieldAria("fuel-litres", errors.litres?.message)} {...form.register("litres", { valueAsNumber: true })} />
      </FormRow>
      <FormRow id="fuel-reason" label="Why is it needed?" error={errors.reason?.message}>
        <Textarea rows={2} {...fieldAria("fuel-reason", errors.reason?.message)} {...form.register("reason")} />
      </FormRow>
      <div className="flex min-h-11 items-center gap-3">
        <Controller
          control={form.control}
          name="low_fuel"
          render={({ field }) => <Checkbox id="fuel-low" checked={field.value} className="size-6" onCheckedChange={(c) => field.onChange(c === true)} />}
        />
        <Label htmlFor="fuel-low" className="text-base">
          Report low fuel (raises an alert)
        </Label>
      </div>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Send fuel request"}
        </NeedsConnectionButton>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

function ReceivedForm({ request, onDone }: { request: FuelRequest; onDone: () => void }) {
  const form = useForm<FuelReceivedForm, unknown, FuelReceivedFormValues>({
    resolver: zodResolver(FuelReceivedForm),
    defaultValues: { litres: request.litres_requested, received_at: harareNowLocal(), not_after: harareNowLocal() },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useConfirmFuelReceivedMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const ids = { litres: `received-litres-${request.id}`, at: `received-at-${request.id}` };
  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { litres: v.litres, received_at: harareLocalToIso(v.received_at) };
    try {
      const updated = await submit.run({ id: request.id, body }, (idempotencyKey) => mutation.mutateAsync({ fuelRequestId: request.id, body, idempotencyKey }));
      toast.success(
        updated.received?.lasts_until_at
          ? `Recorded. Estimated to last until about ${formatHarare(updated.received.lasts_until_at, "time")}.`
          : "Recorded.",
      );
      onDone();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["litres", "received_at"] }).message);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate className={panelClass("well", "flex flex-col gap-3")} aria-label={`Confirm fuel received for ${request.equipment.code}`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormRow id={ids.litres} label="Litres received (L)" error={errors.litres?.message}>
          <Input type="number" step="any" min={0} inputMode="decimal" {...fieldAria(ids.litres, errors.litres?.message)} {...form.register("litres", { valueAsNumber: true })} />
        </FormRow>
        <FormRow id={ids.at} label="Received at" error={errors.received_at?.message} hint="Africa/Harare time">
          <Input type="datetime-local" {...fieldAria(ids.at, errors.received_at?.message, true)} {...form.register("received_at")} />
        </FormRow>
      </div>
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <InfoIcon aria-hidden="true" className="size-4" />
        The server estimates how long this fuel lasts from the machine's working rate.
      </p>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Confirm received"}
        </NeedsConnectionButton>
        <Button type="button" size="lg" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

function FuelRequestItem({ request }: { request: FuelRequest }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <li className={panelClass("card", "flex flex-col gap-2")} aria-label={`Fuel request: ${request.equipment.code}, ${request.litres_requested} L`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-medium">{request.equipment.code}</span>
        <span className="tabular font-semibold">{formatQty(request.litres_requested, "L")}</span>
        <FuelRequestStateBadge state={request.state} />
      </div>
      <p>{request.reason}</p>
      <p className="text-sm text-muted-foreground">
        {request.requested_by_name} · {formatHarare(request.requested_at)}
        {request.decided_by_name ? ` · decided by ${request.decided_by_name}` : ""}
        {request.decision_note ? ` — "${request.decision_note}"` : ""}
      </p>
      {request.received ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          Received {formatQty(request.received.litres, "L")} at {formatHarare(request.received.received_at)}
          {request.received.lasts_until_at ? (
            <span className="inline-flex items-center gap-1">
              · <EstimateBadge kind="expected" /> lasts until ~{formatHarare(request.received.lasts_until_at, "time")}
              <AssumptionsButton label="how long the fuel lasts" assumptions={request.received.lasts_assumptions} />
            </span>
          ) : null}
        </p>
      ) : null}
      {request.state === "approved" ? (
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
    </li>
  );
}

/**
 * Fuel requests (SCP-10). Supervisors never issue fuel: they request it, the Project Manager
 * decides, the Fuel Controller issues it, and the supervisor confirms what reached the machine.
 */
export function FuelRequestsPage() {
  const { shift, mySectionIds, sectionName, isPending } = useTodayShift();
  const requests = useFuelRequests({ limit: 100 });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Fuel requests" description="Ask for fuel and confirm what reached the machine. Fuel is issued only by the Fuel Controller or the Project Manager." />
      <RequirePermission perm="fuel.request">
        {isPending ? <Skeleton className="h-64 w-full" /> : <NewFuelRequestForm sectionIds={mySectionIds} sectionName={sectionName} shiftId={shift?.id ?? null} />}
      </RequirePermission>
      <section aria-labelledby="fuel-requests-title" className="flex flex-col gap-3">
        <h2 id="fuel-requests-title" className="text-lg font-medium">
          Your section's fuel requests
        </h2>
        {requests.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : requests.error ? (
          <ErrorState title={problemMessage(requests.error).title} message={problemMessage(requests.error).detail} onRetry={() => void requests.refetch()} />
        ) : requests.data.items.length === 0 ? (
          <EmptyState icon={FuelIcon} title="No fuel requests yet" />
        ) : (
          <ul className="flex flex-col gap-3" aria-label="Fuel requests">
            {requests.data.items.map((r) => (
              <FuelRequestItem key={r.id} request={r} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
