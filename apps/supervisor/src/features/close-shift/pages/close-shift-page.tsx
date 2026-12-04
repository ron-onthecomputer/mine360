import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, problemMessage, useCloseShiftMutation, useIdempotentSubmit, useSections, useShiftCloseCheck } from "@mine360/api-client";
import { RequirePermission, useMe } from "@mine360/auth";
import { formatHarare, harareLocalToIso, harareNowLocal, isoToHarareLocal } from "@mine360/domain";
import { CloseShiftForm, type CloseShiftRequest } from "@mine360/schemas";
import {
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
  Textarea,
  toast,
} from "@mine360/ui";
import { CalendarXIcon, CircleCheckIcon, Clock3Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { BeforeShiftEnd } from "../../shift-board/components/before-shift-end";
import { useTodayShift } from "../../shared/use-today-shift";

function CloseForm({ shiftId, sectionIds, sectionName }: { shiftId: string; sectionIds: string[]; sectionName: (id: string) => string }) {
  const me = useMe();
  const sections = useSections();
  const form = useForm<CloseShiftForm>({
    resolver: zodResolver(CloseShiftForm),
    defaultValues: { section_id: sectionIds[0] ?? "", handover_note: "", handover_to_name: "", handover_to_id: "", ended_at: harareNowLocal() },
  });
  const { errors, isSubmitting } = form.formState;
  const sectionId = useWatch({ control: form.control, name: "section_id" });
  const takerId = useWatch({ control: form.control, name: "handover_to_id" });
  const check = useShiftCloseCheck(shiftId, { section_id: sectionId });
  // ADD-20: another section's supervisor can take over by name (and accept); otherwise the next
  // supervisor of this section or the Project Manager accepts.
  const takers = (sections.data?.items ?? []).filter((s) => s.supervisor_id && s.supervisor_id !== me?.id);
  const startedAt = check.data?.started_at;
  useEffect(() => {
    form.setValue("not_before", startedAt ? isoToHarareLocal(startedAt) : undefined);
  }, [form, startedAt]);
  const mutation = useCloseShiftMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const blocked = (check.data?.blockers.length ?? 0) > 0;

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body: CloseShiftRequest = {
      section_id: v.section_id,
      handover_note: v.handover_note,
      ended_at: harareLocalToIso(v.ended_at),
      ...(v.handover_to_id ? { handover_to_id: v.handover_to_id } : v.handover_to_name ? { handover_to_name: v.handover_to_name } : {}),
    };
    try {
      // INV-23: closing needs the server; the server re-checks the blockers (409 SEQUENCE_VIOLATION).
      await submit.run({ shiftId, body }, (idempotencyKey) => mutation.mutateAsync({ shiftId, body, idempotencyKey }));
      toast.success(`${sectionName(v.section_id)} shift closed`);
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["section_id", "handover_note", "handover_to_name", "handover_to_id", "ended_at"] }).message);
    }
  });

  if (check.data?.closed_at) {
    return (
      <section aria-label="Shift closed" className={panelClass("card", "flex flex-col gap-2")}>
        <p className="flex items-center gap-2 text-base font-medium">
          <CircleCheckIcon aria-hidden="true" className="size-6" />
          {sectionName(sectionId)} closed by {check.data.closed_by_name} at {formatHarare(check.data.closed_at, "time")}
        </p>
        <p>
          <span className="font-semibold">Handover: </span>
          {check.data.handover_note}
        </p>
        {check.data.started_at || check.data.ended_at ? (
          <p className="flex items-center gap-2 text-sm">
            <Clock3Icon aria-hidden="true" className="size-4" />
            Actual hours: {check.data.started_at ? formatHarare(check.data.started_at, "time") : "start not recorded"}–
            {check.data.ended_at ? formatHarare(check.data.ended_at, "time") : "…"}
          </p>
        ) : null}
        {check.data.handover_to_name ? (
          <p>
            Handed over to {check.data.handover_to_name}:{" "}
            {check.data.handover_accepted_at
              ? `accepted by ${check.data.handover_accepted_by_name ?? "them"} at ${formatHarare(check.data.handover_accepted_at, "time")}`
              : "not accepted yet"}
          </p>
        ) : null}
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {sectionIds.length > 1 ? (
        <FormRow id="close-section" label="Section" error={errors.section_id?.message}>
          <NativeSelect className="w-full" {...fieldAria("close-section", errors.section_id?.message)} {...form.register("section_id")}>
            {sectionIds.map((id) => (
              <NativeSelectOption key={id} value={id}>
                {sectionName(id)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
      ) : null}
      <BeforeShiftEnd shiftId={shiftId} sectionId={sectionId} />
      <form onSubmit={onSubmit} noValidate className={panelClass("card", "flex flex-col gap-4")} aria-label="Close the shift">
        <FormRow id="close-handover" label="Handover for the next shift" error={errors.handover_note?.message} hint="Where machines are, what is unfinished, anything unsafe.">
          <Textarea rows={4} {...fieldAria("close-handover", errors.handover_note?.message, true)} {...form.register("handover_note")} />
        </FormRow>
        <FormRow
          id="close-ended"
          label="Shift ended at"
          error={errors.ended_at?.message}
          hint={startedAt ? `Started at ${formatHarare(startedAt, "time")}. Mines have no fixed hours: enter when work really stopped.` : "Enter when work really stopped."}
        >
          <Input type="datetime-local" {...fieldAria("close-ended", errors.ended_at?.message, true)} {...form.register("ended_at")} />
        </FormRow>
        <FormRow
          id="close-taker"
          label="Who takes over"
          error={errors.handover_to_id?.message}
          hint="The person you name sees the note and accepts the handover."
        >
          <NativeSelect className="w-full" {...fieldAria("close-taker", errors.handover_to_id?.message)} {...form.register("handover_to_id")}>
            <NativeSelectOption value="">The next supervisor of this section or the Project Manager</NativeSelectOption>
            {takers.map((s) => (
              <NativeSelectOption key={s.id} value={s.supervisor_id ?? ""}>
                {s.supervisor_name} ({s.name} supervisor)
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        {takerId === "" ? (
          <FormRow id="close-handover-to" label="Name of the person taking over (optional)" error={errors.handover_to_name?.message}>
            <Input {...fieldAria("close-handover-to", errors.handover_to_name?.message)} {...form.register("handover_to_name")} />
          </FormRow>
        ) : null}
        {message ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {message}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting || blocked || check.isPending}>
            {submit.state === "failed" ? "Not saved — Retry" : blocked ? "Clear the to-do items first" : "Close the shift"}
          </NeedsConnectionButton>
          <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
        </div>
      </form>
    </div>
  );
}

/** Close the shift and write the handover (SCP-11). */
export function CloseShiftPage() {
  const { shift, mySectionIds, sectionName, isPending, error, refetch } = useTodayShift();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Close the shift" description="Check that everything is done, then write the handover." />
      {isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : error ? (
        <ErrorState title={problemMessage(error).title} message={problemMessage(error).detail} onRetry={() => void refetch()} />
      ) : !shift ? (
        <EmptyState icon={CalendarXIcon} title="No shift planned for today" />
      ) : (
        <RequirePermission perm="shift.close" fallback={<EmptyState title="Only section supervisors close a shift" />}>
          <CloseForm shiftId={shift.id} sectionIds={mySectionIds} sectionName={sectionName} />
        </RequirePermission>
      )}
    </div>
  );
}
