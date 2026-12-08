import { zodResolver } from "@hookform/resolvers/zod";
import { useCreateClockEventBatchMutation, useCreateClockEventMutation } from "@mine360/api-client";
import { formatHarare, harareLocalToIso, harareNowLocal, isoToHarareLocal } from "@mine360/domain";
import { ManagerClockForm, type Attendance, type ClockKind } from "@mine360/schemas";
import { fieldAria, FormRow, Input, toast } from "@mine360/ui";
import { useForm } from "react-hook-form";
import { ActionDialog } from "../../shared/components/action-dialog";
import { useActionSubmit } from "../../shared/hooks/use-action-submit";

const TIME_HINT = "Africa/Harare time. Change it if they arrived or left earlier.";
/** Clocks on phones drift: a time up to 5 minutes ahead is still accepted (the server allows it too). */
const DRIFT_MS = 5 * 60_000;

function orderFor(row: Attendance, kind: ClockKind) {
  const previous = kind === "out" ? row.clock_in : row.clock_out;
  if (!previous) return {};
  const label = kind === "out" ? "clock-in" : "clock-out";
  return { not_before: isoToHarareLocal(previous.occurred_at), not_before_label: `${label} (${formatHarare(previous.occurred_at, "time")})` };
}

function defaults(kind: ClockKind, order: object = {}): ManagerClockForm {
  return { kind, occurred_at: harareNowLocal(), not_after: harareNowLocal(new Date(Date.now() + DRIFT_MS)), ...order };
}

/**
 * ADD-40: a Site manager clocks one worker in or out. Needs the server (INV-23): nothing changes
 * on screen until it accepts; Retry resends with the same Idempotency-Key (INV-09); the server's
 * order errors land on the time field (INV-07).
 */
export function ClockDialog({ row, kind, onClose }: { row: Attendance; kind: ClockKind; onClose: () => void }) {
  const form = useForm<ManagerClockForm>({ resolver: zodResolver(ManagerClockForm), defaultValues: defaults(kind, orderFor(row, kind)) });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateClockEventMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["occurred_at"], codeFields: { SEQUENCE_VIOLATION: "occurred_at" } });
  const name = row.employee.name;
  const verb = kind === "in" ? "Clock in" : "Clock out";

  const onSubmit = form.handleSubmit(async (v) => {
    const body = { kind, employee_id: row.employee.id, occurred_at: harareLocalToIso(v.occurred_at) };
    const event = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
    if (event) {
      toast.success(`${name} clocked ${kind} at ${formatHarare(event.occurred_at, "time")}`);
      onClose();
    }
  });

  const id = "clock-time";
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${verb}: ${name}`}
      description={
        kind === "in"
          ? "Recorded as Manual (by you). It marks them present, or late after the 10-minute grace period."
          : "Recorded as Manual (by you)."
      }
      submitLabel={verb}
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <FormRow id={id} label={kind === "in" ? "Clocked in at" : "Clocked out at"} error={errors.occurred_at?.message} hint={TIME_HINT}>
        <Input type="datetime-local" {...fieldAria(id, errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
      </FormRow>
    </ActionDialog>
  );
}

/**
 * ADD-41 "Mark all present": clocks in everyone not marked and not clocked in yet, at one time.
 * All or nothing on the server; a refused person is named in the failure.
 */
export function ClockAllDialog({ rows, onClose }: { rows: Attendance[]; onClose: () => void }) {
  const form = useForm<ManagerClockForm>({ resolver: zodResolver(ManagerClockForm), defaultValues: defaults("in") });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateClockEventBatchMutation();
  // Per-person refusals come back as employee_ids[i]: shown in the failure text, not on a field.
  const action = useActionSubmit({ setError: form.setError, fields: ["occurred_at"] });

  const onSubmit = form.handleSubmit(async (v) => {
    const body = { kind: "in" as const, employee_ids: rows.map((r) => r.employee.id), occurred_at: harareLocalToIso(v.occurred_at) };
    const result = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
    if (result) {
      toast.success(`${result.items.length} ${result.items.length === 1 ? "person" : "people"} clocked in`);
      onClose();
    }
  });

  const id = "clock-all-time";
  const people = rows.length === 1 ? "1 person" : `${rows.length} people`;
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Mark all present"
      description={`Clocks in the ${people} not marked yet, as Manual (by you). Anyone in after the 10-minute grace period is marked late.`}
      submitLabel={`Clock in ${people}`}
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <ul aria-label="People to clock in" className="flex flex-col gap-1 text-sm">
        {rows.map((r) => (
          <li key={r.employee.id}>{r.employee.name}</li>
        ))}
      </ul>
      <FormRow id={id} label="Clocked in at" error={errors.occurred_at?.message} hint={TIME_HINT}>
        <Input type="datetime-local" {...fieldAria(id, errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
      </FormRow>
    </ActionDialog>
  );
}
