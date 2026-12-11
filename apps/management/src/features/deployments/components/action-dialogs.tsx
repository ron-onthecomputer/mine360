import { zodResolver } from "@hookform/resolvers/zod";
import {
  useAttendance,
  useCancelDeploymentMutation,
  useChangeOperatorMutation,
  useDepartDeploymentMutation,
  useEndPauseMutation,
  useFinishDeploymentMutation,
  useRecordMeasurementMutation,
  useRecordFuelAddedMutation,
  useReturnDeploymentMutation,
  useStartPauseMutation,
  useStartWorkMutation,
} from "@mine360/api-client";
import { harareLocalToIso, harareNowLocal } from "@mine360/domain";
import {
  CancelForm,
  ChangeOperatorForm,
  DepartForm,
  FinishForm,
  FuelAddedForm,
  OccurredAtForm,
  PauseForm,
  ResumeForm,
  type Deployment,
  type DeploymentEvent,
  type MeasurementInput,
} from "@mine360/schemas";
import {
  CHOICE_TILE_CLASS,
  fieldAria,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  RadioGroup,
  RadioGroupItem,
  Textarea,
  toast,
} from "@mine360/ui";
import { Controller, useForm, useWatch } from "react-hook-form";
import { useActionSubmit } from "../../shared/hooks/use-action-submit";
import { atOrAfter, notBeforeInstant, openPause, orderContext, type LifecycleAction } from "../lib/lifecycle";
import { ActionDialog } from "../../shared/components/action-dialog";

export interface ActionDialogBaseProps {
  deployment: Deployment;
  events: DeploymentEvent[];
  onClose: () => void;
}

const TIME_HINT = "Africa/Harare time";
const optionalNumber = (v: unknown) => (v === "" || v === null || v === undefined ? undefined : Number(v));

/** Local form time → UTC, never earlier than the previous step within the same minute. */
function toIso(local: string, action: LifecycleAction, events: DeploymentEvent[]): string {
  return atOrAfter(harareLocalToIso(local), notBeforeInstant(action, events));
}

function done(message: string, onClose: () => void) {
  toast.success(message);
  onClose();
}

/* ------------------------------------------------------------------------------------------ */
/* Depart (manual fallback)                                                                   */
/* ------------------------------------------------------------------------------------------ */

export function DepartDialog({ deployment, events, onClose }: ActionDialogBaseProps) {
  const form = useForm<DepartForm>({
    resolver: zodResolver(DepartForm),
    defaultValues: { occurred_at: harareNowLocal(), note: "", ...orderContext("depart", events) },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useDepartDeploymentMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["occurred_at", "note"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const variables = { deploymentId: deployment.id, body: { occurred_at: toIso(v.occurred_at, "depart", events), ...(v.note ? { note: v.note } : {}) } };
    if (await action.run(variables, (key) => mutation.mutateAsync({ ...variables, idempotencyKey: key }))) {
      done(`Departure of ${deployment.primary_equipment.code} recorded (manual)`, onClose);
    }
  });
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Record departure: ${deployment.primary_equipment.code}`}
      description="Use this when the camera or GPS did not record the departure. It is saved as a manual time with your name."
      submitLabel="Record departure"
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <FormRow id="depart-time" label="Departed at" error={errors.occurred_at?.message} hint={TIME_HINT}>
        <Input type="datetime-local" {...fieldAria("depart-time", errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
      </FormRow>
      <FormRow id="depart-note" label="Note (optional)" error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria("depart-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
    </ActionDialog>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Start work and Return: a single time                                                       */
/* ------------------------------------------------------------------------------------------ */

function SingleTimeDialog({
  deployment,
  events,
  onClose,
  kind,
}: ActionDialogBaseProps & { kind: "start" | "return" }) {
  const form = useForm<OccurredAtForm>({
    resolver: zodResolver(OccurredAtForm),
    defaultValues: { occurred_at: harareNowLocal(), ...orderContext(kind, events) },
  });
  const { errors, isSubmitting } = form.formState;
  const start = useStartWorkMutation();
  const back = useReturnDeploymentMutation();
  const mutation = kind === "start" ? start : back;
  const action = useActionSubmit({ setError: form.setError, fields: ["occurred_at"] });
  const code = deployment.primary_equipment.code;
  const onSubmit = form.handleSubmit(async (v) => {
    const variables = { deploymentId: deployment.id, body: { occurred_at: toIso(v.occurred_at, kind, events) } };
    if (await action.run(variables, (key) => mutation.mutateAsync({ ...variables, idempotencyKey: key }))) {
      done(kind === "start" ? `Work start of ${code} recorded` : `${code} recorded back at base`, onClose);
    }
  });
  const id = `${kind}-time`;
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={kind === "start" ? `Start work: ${code}` : `Return to base: ${code}`}
      submitLabel={kind === "start" ? "Record work start" : "Record return"}
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <FormRow id={id} label={kind === "start" ? "Work started at" : "Returned at"} error={errors.occurred_at?.message} hint={TIME_HINT}>
        <Input type="datetime-local" {...fieldAria(id, errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
      </FormRow>
    </ActionDialog>
  );
}

export const StartDialog = (props: ActionDialogBaseProps) => <SingleTimeDialog {...props} kind="start" />;
export const ReturnDialog = (props: ActionDialogBaseProps) => <SingleTimeDialog {...props} kind="return" />;

/* ------------------------------------------------------------------------------------------ */
/* Pause (INV-12) and Resume                                                                  */
/* ------------------------------------------------------------------------------------------ */

export function PauseDialog({ deployment, events, onClose }: ActionDialogBaseProps) {
  const form = useForm<PauseForm>({
    resolver: zodResolver(PauseForm),
    defaultValues: { reason: "", started_at: harareNowLocal(), ...orderContext("pause", events) },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useStartPauseMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["reason", "engine_running", "started_at"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const variables = {
      deploymentId: deployment.id,
      body: { reason: v.reason, engine_running: v.engine_running === "yes", started_at: toIso(v.started_at, "pause", events) },
    };
    if (await action.run(variables, (key) => mutation.mutateAsync({ ...variables, idempotencyKey: key }))) {
      done(`${deployment.primary_equipment.code} paused`, onClose);
    }
  });
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Pause: ${deployment.primary_equipment.code}`}
      description="A recorded pause stops delay alerts for this machine."
      submitLabel="Record pause"
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <FormRow id="pause-reason" label="Reason for the pause" error={errors.reason?.message}>
        <Textarea rows={2} {...fieldAria("pause-reason", errors.reason?.message)} {...form.register("reason")} />
      </FormRow>
      <FieldSet data-invalid={errors.engine_running ? true : undefined}>
        <FieldLegend className="text-sm font-semibold">Is the engine still running?</FieldLegend>
        <Controller
          control={form.control}
          name="engine_running"
          render={({ field }) => (
            <RadioGroup
              value={field.value ?? ""}
              onValueChange={field.onChange}
              aria-invalid={errors.engine_running ? true : undefined}
              aria-describedby={errors.engine_running ? "pause-engine-error" : undefined}
              className="grid grid-cols-2 gap-2"
            >
              {(["yes", "no"] as const).map((value) => (
                <FieldLabel
                  key={value}
                  htmlFor={`pause-engine-${value}`}
                  className={CHOICE_TILE_CLASS}
                >
                  <RadioGroupItem id={`pause-engine-${value}`} value={value} />
                  {value === "yes" ? "Yes, running" : "No, switched off"}
                </FieldLabel>
              ))}
            </RadioGroup>
          )}
        />
        {errors.engine_running ? (
          <p id="pause-engine-error" role="alert" className="text-sm text-destructive">
            {errors.engine_running.message}
          </p>
        ) : null}
      </FieldSet>
      <FormRow id="pause-time" label="Paused at" error={errors.started_at?.message} hint={TIME_HINT}>
        <Input type="datetime-local" {...fieldAria("pause-time", errors.started_at?.message, true)} {...form.register("started_at")} />
      </FormRow>
    </ActionDialog>
  );
}

export function ResumeDialog({ deployment, events, onClose }: ActionDialogBaseProps) {
  const pause = openPause(events);
  const form = useForm<ResumeForm>({
    resolver: zodResolver(ResumeForm),
    defaultValues: { ended_at: harareNowLocal(), ...orderContext("resume", events) },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useEndPauseMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["ended_at"] });
  const onSubmit = form.handleSubmit(async (v) => {
    if (!pause) return;
    const variables = { deploymentId: deployment.id, pauseId: pause.pauseId, body: { ended_at: toIso(v.ended_at, "resume", events) } };
    if (await action.run(variables, (key) => mutation.mutateAsync({ ...variables, idempotencyKey: key }))) {
      done(`${deployment.primary_equipment.code} back at work`, onClose);
    }
  });
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Resume work: ${deployment.primary_equipment.code}`}
      submitLabel="Record resume"
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={pause ? action.failure : "The open pause could not be found. Reload the page."}
    >
      <FormRow id="resume-time" label="Resumed at" error={errors.ended_at?.message} hint={TIME_HINT}>
        <Input type="datetime-local" {...fieldAria("resume-time", errors.ended_at?.message, true)} {...form.register("ended_at")} />
      </FormRow>
    </ActionDialog>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Fuel added (INV-18: a field note, separate from store issues)                              */
/* ------------------------------------------------------------------------------------------ */

export function FuelAddedDialog({ deployment, events, onClose }: ActionDialogBaseProps) {
  const form = useForm<FuelAddedForm>({
    resolver: zodResolver(FuelAddedForm),
    defaultValues: { occurred_at: harareNowLocal(), note: "", ...orderContext("fuel", events) },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useRecordFuelAddedMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["litres", "occurred_at", "note"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const variables = { deploymentId: deployment.id, body: { litres: v.litres, occurred_at: toIso(v.occurred_at, "fuel", events), note: v.note } };
    if (await action.run(variables, (key) => mutation.mutateAsync({ ...variables, idempotencyKey: key }))) {
      done(`${v.litres} L added to ${deployment.primary_equipment.code} recorded`, onClose);
    }
  });
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Fuel added: ${deployment.primary_equipment.code}`}
      description="A field record. The store's official issue is recorded separately and both are reconciled."
      submitLabel="Record fuel added"
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <FormRow id="fuel-litres" label="Fuel added (L)" error={errors.litres?.message}>
        <Input type="number" inputMode="decimal" min={0} step="any" {...fieldAria("fuel-litres", errors.litres?.message)} {...form.register("litres", { valueAsNumber: true })} />
      </FormRow>
      <FormRow id="fuel-time" label="Added at" error={errors.occurred_at?.message} hint={TIME_HINT}>
        <Input type="datetime-local" {...fieldAria("fuel-time", errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
      </FormRow>
      <FormRow id="fuel-note" label="Where the fuel came from" error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria("fuel-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
    </ActionDialog>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Finish (INV-10)                                                                            */
/* ------------------------------------------------------------------------------------------ */

const FINISH_STATUS = [
  { value: "measured", label: "Measured" },
  { value: "not_yet_available", label: "Not measured yet" },
  { value: "not_measurable", label: "Cannot be measured" },
] as const;

export function FinishDialog({ deployment, events, onClose }: ActionDialogBaseProps) {
  const form = useForm<FinishForm>({
    resolver: zodResolver(FinishForm),
    defaultValues: { occurred_at: harareNowLocal(), status: "measured", method: "", reason_if_missing: "", ...orderContext("finish", events) },
  });
  const { errors, isSubmitting } = form.formState;
  const status = useWatch({ control: form.control, name: "status" });
  const mutation = useFinishDeploymentMutation();
  const action = useActionSubmit({
    setError: form.setError,
    fields: ["occurred_at", "status", "quantity", "unit", "method", "reason_if_missing"],
    mapField: (path) => path.replace(/^measurement\./, ""),
  });
  const onSubmit = form.handleSubmit(async (v) => {
    const measurement: MeasurementInput =
      v.status === "measured"
        ? { status: "measured", quantity: v.quantity, unit: v.unit, method: v.method }
        : { status: v.status, reason_if_missing: v.reason_if_missing };
    const variables = { deploymentId: deployment.id, body: { occurred_at: toIso(v.occurred_at, "finish", events), measurement } };
    if (await action.run(variables, (key) => mutation.mutateAsync({ ...variables, idempotencyKey: key }))) {
      done(`${deployment.primary_equipment.code} finished`, onClose);
    }
  });
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Finish: ${deployment.primary_equipment.code}`}
      description="Give the measured output, or say why there is no measurement. Never enter 0 for a missing measurement."
      submitLabel="Record finish"
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <FormRow id="finish-time" label="Finished at" error={errors.occurred_at?.message} hint={TIME_HINT}>
        <Input type="datetime-local" {...fieldAria("finish-time", errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
      </FormRow>
      <FieldSet>
        <FieldLegend className="text-sm font-semibold">Output</FieldLegend>
        <Controller
          control={form.control}
          name="status"
          render={({ field }) => (
            <RadioGroup value={field.value} onValueChange={field.onChange} className="grid gap-2">
              {FINISH_STATUS.map((o) => (
                <FieldLabel
                  key={o.value}
                  htmlFor={`finish-status-${o.value}`}
                  className={CHOICE_TILE_CLASS}
                >
                  <RadioGroupItem id={`finish-status-${o.value}`} value={o.value} />
                  {o.label}
                </FieldLabel>
              ))}
            </RadioGroup>
          )}
        />
      </FieldSet>
      {status === "measured" ? (
        <>
          <div className="grid grid-cols-fill-auto gap-3">
            <FormRow id="finish-quantity" label="Measured quantity" error={errors.quantity?.message}>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                {...fieldAria("finish-quantity", errors.quantity?.message)}
                {...form.register("quantity", { setValueAs: optionalNumber })}
              />
            </FormRow>
            <FormRow id="finish-unit" label="Unit" error={errors.unit?.message}>
              <NativeSelect className="w-28" {...fieldAria("finish-unit", errors.unit?.message)} {...form.register("unit", { setValueAs: (v) => (v === "" ? undefined : v) })}>
                <NativeSelectOption value="">Choose…</NativeSelectOption>
                <NativeSelectOption value="t">t (tonnes)</NativeSelectOption>
                <NativeSelectOption value="m3">m³</NativeSelectOption>
              </NativeSelect>
            </FormRow>
          </div>
          <FormRow id="finish-method" label="How it was measured" error={errors.method?.message} hint="e.g. weighbridge tickets, truck count × box volume">
            <Input {...fieldAria("finish-method", errors.method?.message, true)} {...form.register("method")} />
          </FormRow>
        </>
      ) : (
        <FormRow id="finish-reason" label="Why there is no measurement" error={errors.reason_if_missing?.message}>
          <Textarea rows={2} {...fieldAria("finish-reason", errors.reason_if_missing?.message)} {...form.register("reason_if_missing")} />
        </FormRow>
      )}
    </ActionDialog>
  );
}

/** Output that was "not measured yet" at the finish (ADD-08). */
export function MeasurementDialog({ deployment, onClose }: ActionDialogBaseProps) {
  const form = useForm<FinishForm>({
    resolver: zodResolver(FinishForm),
    defaultValues: { occurred_at: harareNowLocal(), status: "measured", method: "", reason_if_missing: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const status = useWatch({ control: form.control, name: "status" });
  const mutation = useRecordMeasurementMutation();
  const action = useActionSubmit({
    setError: form.setError,
    fields: ["occurred_at", "status", "quantity", "unit", "method", "reason_if_missing"],
    mapField: (path) => path.replace(/^measurement\./, ""),
  });
  const onSubmit = form.handleSubmit(async (v) => {
    const measurement: MeasurementInput =
      v.status === "measured"
        ? { status: "measured", quantity: v.quantity, unit: v.unit, method: v.method }
        : { status: v.status, reason_if_missing: v.reason_if_missing };
    const variables = { deploymentId: deployment.id, body: { measurement } };
    if (await action.run(variables, (key) => mutation.mutateAsync({ ...variables, idempotencyKey: key }))) {
      done(`${deployment.primary_equipment.code} output recorded`, onClose);
    }
  });
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Record output: ${deployment.primary_equipment.code}`}
      description="Give the measured output, or say why there is no measurement. Never enter 0 for a missing measurement."
      submitLabel="Record output"
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <FieldSet>
        <FieldLegend className="text-sm font-semibold">Output</FieldLegend>
        <Controller
          control={form.control}
          name="status"
          render={({ field }) => (
            <RadioGroup value={field.value} onValueChange={field.onChange} className="grid gap-2">
              {FINISH_STATUS.filter((o) => o.value !== "not_yet_available").map((o) => (
                <FieldLabel
                  key={o.value}
                  htmlFor={`output-status-${o.value}`}
                  className={CHOICE_TILE_CLASS}
                >
                  <RadioGroupItem id={`output-status-${o.value}`} value={o.value} />
                  {o.label}
                </FieldLabel>
              ))}
            </RadioGroup>
          )}
        />
      </FieldSet>
      {status === "measured" ? (
        <>
          <div className="grid grid-cols-fill-auto gap-3">
            <FormRow id="output-quantity" label="Measured quantity" error={errors.quantity?.message}>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                {...fieldAria("output-quantity", errors.quantity?.message)}
                {...form.register("quantity", { setValueAs: optionalNumber })}
              />
            </FormRow>
            <FormRow id="output-unit" label="Unit" error={errors.unit?.message}>
              <NativeSelect className="w-28" {...fieldAria("output-unit", errors.unit?.message)} {...form.register("unit", { setValueAs: (v) => (v === "" ? undefined : v) })}>
                <NativeSelectOption value="">Choose…</NativeSelectOption>
                <NativeSelectOption value="t">t (tonnes)</NativeSelectOption>
                <NativeSelectOption value="m3">m³</NativeSelectOption>
              </NativeSelect>
            </FormRow>
          </div>
          <FormRow id="output-method" label="How it was measured" error={errors.method?.message} hint="e.g. weighbridge tickets, truck count × box volume">
            <Input {...fieldAria("output-method", errors.method?.message, true)} {...form.register("method")} />
          </FormRow>
        </>
      ) : (
        <FormRow id="output-reason" label="Why there is no measurement" error={errors.reason_if_missing?.message}>
          <Textarea rows={2} {...fieldAria("output-reason", errors.reason_if_missing?.message)} {...form.register("reason_if_missing")} />
        </FormRow>
      )}
    </ActionDialog>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Cancel (INV-08)                                                                            */
/* ------------------------------------------------------------------------------------------ */

export function CancelDialog({ deployment, onClose }: ActionDialogBaseProps) {
  const form = useForm<CancelForm>({ resolver: zodResolver(CancelForm), defaultValues: { reason: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCancelDeploymentMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["reason"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const variables = { deploymentId: deployment.id, body: { reason: v.reason } };
    if (await action.run(variables, (key) => mutation.mutateAsync({ ...variables, idempotencyKey: key }))) {
      done(`Release of ${deployment.primary_equipment.code} cancelled; its machines are free again`, onClose);
    }
  });
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Cancel release: ${deployment.primary_equipment.code}`}
      description="Only possible before the machine departs. The bookings are freed."
      submitLabel="Cancel release"
      destructive
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <FormRow id="cancel-reason" label="Reason for cancelling" error={errors.reason?.message}>
        <Textarea rows={2} {...fieldAria("cancel-reason", errors.reason?.message)} {...form.register("reason")} />
      </FormRow>
    </ActionDialog>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Change the operator (ADD-76)                                                                */
/* ------------------------------------------------------------------------------------------ */

/**
 * A new operator takes over mid-shift. The original operator and the handover time stay on the
 * timeline (INV-01/02); a busy operator is refused on the field (409 BOOKING_CONFLICT, INV-06).
 */
export function ChangeOperatorDialog({ deployment, onClose }: ActionDialogBaseProps) {
  const crew = useAttendance(deployment.shift_id, { limit: 200 });
  const form = useForm<ChangeOperatorForm>({ resolver: zodResolver(ChangeOperatorForm), defaultValues: { operator_id: "", occurred_at: harareNowLocal(), reason: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useChangeOperatorMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["operator_id", "occurred_at", "reason"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const variables = { deploymentId: deployment.id, body: { operator_id: v.operator_id, occurred_at: harareLocalToIso(v.occurred_at), reason: v.reason.trim() } };
    const saved = await action.run(variables, (key) => mutation.mutateAsync({ ...variables, idempotencyKey: key }));
    if (saved) done(`${saved.operator.name} now operates ${deployment.primary_equipment.code}; ${deployment.operator.name}'s time is kept`, onClose);
  });
  const options = (crew.data?.items ?? []).filter((a) => a.employee.id !== deployment.operator.id);
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Change the operator: ${deployment.primary_equipment.code}`}
      description={`${deployment.operator.name} hands over. Their time on the machine stays on the record.`}
      submitLabel="Change the operator"
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <FormRow id="op-new" label="New operator" error={errors.operator_id?.message}>
        <NativeSelect className="w-full" {...fieldAria("op-new", errors.operator_id?.message, true)} {...form.register("operator_id")}>
          <NativeSelectOption value="">{crew.isPending ? "Loading crew…" : "Choose…"}</NativeSelectOption>
          {options.map((a) => (
            <NativeSelectOption key={a.employee.id} value={a.employee.id} disabled={a.status === "absent" || a.status === "leave"}>
              {a.employee.name} ({a.status ?? "not marked"})
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      <FormRow id="op-at" label="Handed over at" hint={TIME_HINT} error={errors.occurred_at?.message}>
        <Input type="datetime-local" {...fieldAria("op-at", errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
      </FormRow>
      <FormRow id="op-reason" label="Why the operator changes" error={errors.reason?.message}>
        <Textarea rows={2} {...fieldAria("op-reason", errors.reason?.message, true)} {...form.register("reason")} />
      </FormRow>
    </ActionDialog>
  );
}
