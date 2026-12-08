import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, problemMessage, useAcceptHandoverMutation, useIdempotentSubmit, useShiftClosures, useStartShiftMutation } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare, harareLocalToIso, harareNowLocal } from "@mine360/domain";
import { StartShiftForm, type Shift, type ShiftClosure } from "@mine360/schemas";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  fieldAria,
  FormRow,
  Input,
  NeedsConnectionButton,
  panelClass,
  toast,
} from "@mine360/ui";
import { CircleCheckIcon, Clock3Icon, HandshakeIcon, PlayIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";

function StartDialog({ shift, sectionId, sectionName, onClose }: { shift: Shift; sectionId: string; sectionName: string; onClose: () => void }) {
  const form = useForm<StartShiftForm>({ resolver: zodResolver(StartShiftForm), defaultValues: { started_at: harareNowLocal() } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useStartShiftMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { section_id: sectionId, started_at: harareLocalToIso(v.started_at) };
    try {
      // INV-23: needs the server; the key is reused on Retry (INV-09).
      await submit.run({ shiftId: shift.id, body }, (idempotencyKey) => mutation.mutateAsync({ shiftId: shift.id, body, idempotencyKey }));
      toast.success(`${sectionName} shift started at ${v.started_at.slice(11)}`);
      onClose();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["started_at"] });
    }
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Start the {sectionName} shift</DialogTitle>
            <DialogDescription>
              Planned {formatHarare(shift.starts_at, "time")}–{formatHarare(shift.ends_at, "time")}. Lateness counts from the time you enter here.
            </DialogDescription>
          </DialogHeader>
          <FormRow id="start-at" label="Work started at" error={errors.started_at?.message}>
            <Input type="datetime-local" {...fieldAria("start-at", errors.started_at?.message, true)} {...form.register("started_at")} />
          </FormRow>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <NeedsConnectionButton type="submit" disabled={isSubmitting}>
              {submit.state === "failed" ? "Not saved — Retry" : "Start the shift"}
            </NeedsConnectionButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * #40: mines run without fixed hours. The supervisor records when each section's shift actually
 * started; the end is recorded when the shift is closed.
 */
export function ShiftHours({ shift, sectionIds, sectionName }: { shift: Shift; sectionIds: string[]; sectionName: (id: string) => string }) {
  const [starting, setStarting] = useState<string | null>(null);
  return (
    <section aria-label="Shift hours" className={panelClass("card", "flex flex-col gap-3")}>
      <h2 className="flex items-center gap-2 text-base font-medium">
        <Clock3Icon aria-hidden="true" className="size-5" />
        Shift hours
      </h2>
      <ul className="flex flex-col gap-2">
        {sectionIds.map((id) => {
          const hours = shift.section_hours?.find((h) => h.section_id === id);
          return (
            <li key={id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex flex-col">
                <span className="font-semibold">{sectionName(id)}</span>
                <span className="text-sm text-muted-foreground">
                  Planned {formatHarare(shift.starts_at, "time")}–{formatHarare(shift.ends_at, "time")}
                </span>
              </span>
              {hours?.started_at ? (
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant="success">
                    <CircleCheckIcon aria-hidden="true" />
                    Started {formatHarare(hours.started_at, "time")}
                  </Badge>
                  {hours.ended_at ? <Badge variant="outline">Ended {formatHarare(hours.ended_at, "time")}</Badge> : null}
                  <span className="text-muted-foreground">by {hours.started_by_name}</span>
                </span>
              ) : (
                <RequirePermission perm="shift.close">
                  {/* ADD-37: one button per section, so each names its section for screen readers. */}
                  <NeedsConnectionButton onClick={() => setStarting(id)} aria-label={`Start the ${sectionName(id)} shift`}>
                    <PlayIcon aria-hidden="true" />
                    Start the shift
                  </NeedsConnectionButton>
                </RequirePermission>
              )}
            </li>
          );
        })}
      </ul>
      {starting ? <StartDialog shift={shift} sectionId={starting} sectionName={sectionName(starting)} onClose={() => setStarting(null)} /> : null}
    </section>
  );
}

function HandoverCard({ closure, sectionName }: { closure: ShiftClosure; sectionName: string }) {
  const mutation = useAcceptHandoverMutation();
  const submit = useIdempotentSubmit();
  const accept = async () => {
    const variables = { shiftId: closure.shift_id, sectionId: closure.section_id };
    try {
      await submit.run(variables, (idempotencyKey) => mutation.mutateAsync({ ...variables, idempotencyKey }));
      toast.success(`You accepted the ${sectionName} handover`);
    } catch (error) {
      toast.error(problemMessage(error).detail);
    }
  };
  return (
    <li className={panelClass("well", "flex flex-col gap-2 p-3")}>
      <p className="font-semibold">
        {sectionName} · closed by {closure.closed_by_name} at {formatHarare(closure.closed_at, "time")}
      </p>
      <p className="whitespace-pre-line">“{closure.handover_note}”</p>
      <NeedsConnectionButton className="self-start" onClick={() => void accept()} disabled={mutation.isPending}>
        <HandshakeIcon aria-hidden="true" />
        {submit.state === "failed" ? "Not saved — Retry" : "Accept the handover"}
      </NeedsConnectionButton>
    </li>
  );
}

/** ADD-20: handovers named to me that I have not accepted yet. */
export function HandoversForMe({ sectionName }: { sectionName: (id: string) => string }) {
  const closures = useShiftClosures({ for_me: true, pending: true, limit: 20 }, { refetchInterval: 60_000 });
  const items = closures.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section aria-label="Handovers for you" className={panelClass("card", "flex flex-col gap-3 ring-2 ring-warning")}>
      <h2 className="flex items-center gap-2 text-base font-medium">
        <HandshakeIcon aria-hidden="true" className="size-5" />
        Handovers for you ({items.length})
      </h2>
      <ul className="flex flex-col gap-2">
        {items.map((c) => (
          <HandoverCard key={`${c.shift_id}-${c.section_id}`} closure={c} sectionName={sectionName(c.section_id)} />
        ))}
      </ul>
    </section>
  );
}
