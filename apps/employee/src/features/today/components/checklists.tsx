import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useCreateChecklistMutation, useIdempotentSubmit } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import {
  END_OF_SHIFT_ITEMS,
  EndChecklistForm,
  START_OF_SHIFT_ITEMS,
  StartChecklistForm,
  type Checklist,
  type CreateChecklistRequest,
} from "@mine360/schemas";
import { fieldAria, FormRow, Input, NeedsConnectionButton, panelClass, SaveStateIndicator, Textarea, toast, YesNoField } from "@mine360/ui";
import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { Controller, useForm, useWatch, type FieldPath } from "react-hook-form";

const START_KEYS = START_OF_SHIFT_ITEMS.map((i) => i.key as string);
const END_KEYS = END_OF_SHIFT_ITEMS.map((i) => i.key as string);

function Done({ title, checklist, extra }: { title: string; checklist: Checklist; extra?: string }) {
  const no = checklist.items.filter((i) => !i.ok).length;
  return (
    <section aria-label={title} className={panelClass("card", "flex flex-col gap-1")}>
      <p className="flex items-center gap-2 font-semibold">
        <CircleCheckIcon aria-hidden="true" className="size-5" />
        {title} done at {formatHarare(checklist.completed_at, "time")}
      </p>
      {no > 0 ? (
        <p className="flex items-center gap-2 text-sm font-semibold">
          <TriangleAlertIcon aria-hidden="true" className="size-4" />
          {no} item(s) answered No — your supervisor was told.
        </p>
      ) : null}
      {extra ? <p className="text-sm">{extra}</p> : null}
    </section>
  );
}

/** Start-of-shift safety checklist with "PPE available?" (SCP-12). Needs the server (INV-23). */
export function StartChecklistCard({ shiftId, deploymentId, done }: { shiftId: string; deploymentId: string | null; done: Checklist | null }) {
  const form = useForm<StartChecklistForm>({
    resolver: zodResolver(StartChecklistForm),
    defaultValues: { shift_id: shiftId, items: {}, item_keys: START_KEYS, ppe_ok: undefined, ppe_missing: "" },
  });
  const ppe = useWatch({ control: form.control, name: "ppe_ok" });
  const mutation = useCreateChecklistMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const { errors, isSubmitting } = form.formState;

  if (done) {
    return (
      <Done
        title="Safety checklist"
        checklist={done}
        extra={done.ppe_ok === false ? `PPE missing: ${done.ppe_missing ?? "not said"}` : "PPE available"}
      />
    );
  }

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body: CreateChecklistRequest = {
      kind: "start_of_shift",
      shift_id: shiftId,
      ...(deploymentId ? { deployment_id: deploymentId } : {}),
      items: START_KEYS.map((key) => ({ key, ok: v.items[key] === "yes" })),
      ppe_ok: v.ppe_ok === "yes",
      ...(v.ppe_ok === "no" ? { ppe_missing: v.ppe_missing } : {}),
    };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success("Safety checklist saved");
    } catch (error) {
      const fields = ["ppe_ok", "ppe_missing", ...START_KEYS.map((k) => `items.${k}`)] as FieldPath<StartChecklistForm>[];
      setMessage(applyServerErrors(error, form.setError, { fields }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Safety checklist" className={panelClass("card", "flex flex-col gap-4")}>
      <h2 className="text-base font-medium">Safety checklist (start of shift)</h2>
      {START_OF_SHIFT_ITEMS.map((item) => (
        <Controller
          key={item.key}
          control={form.control}
          name={`items.${item.key}`}
          render={({ field }) => (
            <YesNoField id={`start-${item.key}`} legend={item.label} value={field.value} onChange={field.onChange} error={errors.items?.[item.key]?.message} />
          )}
        />
      ))}
      <Controller
        control={form.control}
        name="ppe_ok"
        render={({ field }) => (
          <YesNoField
            id="start-ppe"
            legend="Is your PPE available (hard hat, boots, gloves, reflective vest, ear protection)?"
            value={field.value}
            onChange={field.onChange}
            error={errors.ppe_ok?.message}
          />
        )}
      />
      {ppe === "no" ? (
        <FormRow id="start-ppe-missing" label="What PPE is missing?" error={errors.ppe_missing?.message}>
          <Input className="h-control-lg" {...fieldAria("start-ppe-missing", errors.ppe_missing?.message)} {...form.register("ppe_missing")} />
        </FormRow>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Save checklist"}
        </NeedsConnectionButton>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

/** End-of-shift checklist and handover (SCP-12). Opens after the start checklist. */
export function EndChecklistCard({
  shiftId,
  deploymentId,
  done,
  startDone,
  defaultHandover,
}: {
  shiftId: string;
  deploymentId: string | null;
  done: Checklist | null;
  startDone: boolean;
  defaultHandover: string | null;
}) {
  const form = useForm<EndChecklistForm>({
    resolver: zodResolver(EndChecklistForm),
    defaultValues: { shift_id: shiftId, items: {}, item_keys: END_KEYS, handover_to_name: defaultHandover ?? "", note: "" },
  });
  const mutation = useCreateChecklistMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const { errors, isSubmitting } = form.formState;

  if (done) return <Done title="End-of-shift checklist" checklist={done} extra={done.handover_to_name ? `Handed over to ${done.handover_to_name}` : undefined} />;
  if (!startDone) return null;

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body: CreateChecklistRequest = {
      kind: "end_of_shift",
      shift_id: shiftId,
      ...(deploymentId ? { deployment_id: deploymentId } : {}),
      items: END_KEYS.map((key) => ({ key, ok: v.items[key] === "yes" })),
      handover_to_name: v.handover_to_name,
      ...(v.note ? { note: v.note } : {}),
    };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success("End-of-shift checklist saved");
    } catch (error) {
      const fields = ["handover_to_name", "note", ...END_KEYS.map((k) => `items.${k}`)] as FieldPath<EndChecklistForm>[];
      setMessage(applyServerErrors(error, form.setError, { fields }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate aria-label="End-of-shift checklist" className={panelClass("card", "flex flex-col gap-4")}>
      <h2 className="text-base font-medium">End of shift and handover</h2>
      {END_OF_SHIFT_ITEMS.map((item) => (
        <Controller
          key={item.key}
          control={form.control}
          name={`items.${item.key}`}
          render={({ field }) => (
            <YesNoField id={`end-${item.key}`} legend={item.label} value={field.value} onChange={field.onChange} error={errors.items?.[item.key]?.message} />
          )}
        />
      ))}
      <FormRow id="end-handover" label="Handed over to (next operator or supervisor)" error={errors.handover_to_name?.message}>
        <Input className="h-control-lg" {...fieldAria("end-handover", errors.handover_to_name?.message)} {...form.register("handover_to_name")} />
      </FormRow>
      <FormRow id="end-note" label="Anything they should know? (optional)" error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria("end-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Save and hand over"}
        </NeedsConnectionButton>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}
