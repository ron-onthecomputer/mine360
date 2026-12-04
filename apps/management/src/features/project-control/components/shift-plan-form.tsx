import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useIdempotentSubmit, useSetShiftTargetsMutation } from "@mine360/api-client";
import { formatHarare, shiftLabel } from "@mine360/domain";
import { ShiftTargetsForm, type SetShiftTargetsRequest, type Shift } from "@mine360/schemas";
import { Button, fieldAria, FormRow, Input, NeedsConnectionButton, panelClass, SaveStateIndicator, toast } from "@mine360/ui";
import { useState } from "react";
import { useForm } from "react-hook-form";

const asText = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));

/**
 * The Project Manager's targets for one planned shift: the whole shift and each section (ADD-17).
 * Supervisors plan the shifts (ADD-15). Targets can change until the shift ends; each change is audited.
 */
export function ShiftTargetsFormView({ shift, sectionName, onDone }: { shift: Shift; sectionName: (id: string) => string; onDone: () => void }) {
  const form = useForm<ShiftTargetsForm>({
    resolver: zodResolver(ShiftTargetsForm),
    defaultValues: {
      target_t: asText(shift.target_t),
      sections: Object.fromEntries(shift.section_ids.map((id) => [id, asText(shift.section_targets.find((t) => t.section_id === id)?.target_t)])),
    },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useSetShiftTargetsMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const id = (name: string) => `targets-${name}-${shift.id}`;

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body: SetShiftTargetsRequest = {
      ...(v.target_t ? { target_t: Number(v.target_t) } : {}),
      section_targets: Object.entries(v.sections)
        .filter(([, value]) => value !== "")
        .map(([section_id, value]) => ({ section_id, target_t: Number(value) })),
    };
    try {
      await submit.run({ id: shift.id, body }, (idempotencyKey) => mutation.mutateAsync({ shiftId: shift.id, body, idempotencyKey }));
      toast.success("Targets saved");
      onDone();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["target_t"] }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate aria-label={`Targets for ${formatHarare(shift.starts_at, "weekday-date")} ${shiftLabel(shift)}`} className={panelClass("well", "flex flex-col gap-3")}>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormRow id={id("total")} label="Whole shift (t)" error={errors.target_t?.message}>
          <Input inputMode="decimal" {...fieldAria(id("total"), errors.target_t?.message)} {...form.register("target_t")} />
        </FormRow>
        {shift.section_ids.map((sectionId) => (
          <FormRow key={sectionId} id={id(sectionId)} label={`${sectionName(sectionId)} (t)`} error={errors.sections?.[sectionId]?.message}>
            <Input inputMode="decimal" {...fieldAria(id(sectionId), errors.sections?.[sectionId]?.message)} {...form.register(`sections.${sectionId}`)} />
          </FormRow>
        ))}
      </div>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Save targets"}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}
