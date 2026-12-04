import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useEscalateShiftRequestMutation, useIdempotentSubmit } from "@mine360/api-client";
import { SHIFT_REQUEST_KIND_LABELS } from "@mine360/domain";
import { EscalateRequestForm, optionalMoney, SHIFT_REQUEST_KINDS, type EscalateShiftRequestRequest, type ShiftRequest } from "@mine360/schemas";
import {
  Button,
  Checkbox,
  fieldAria,
  FormRow,
  Input,
  Label,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  panelClass,
  SaveStateIndicator,
  Textarea,
  toast,
} from "@mine360/ui";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";

/** Passes a request to the Project Manager, changed first if needed. The PM sees both versions (ADD-11). */
export function EscalateForm({ request, onDone }: { request: ShiftRequest; onDone: () => void }) {
  const form = useForm<EscalateRequestForm>({
    resolver: zodResolver(EscalateRequestForm),
    defaultValues: {
      adjust: false,
      kind: request.kind,
      note: request.note,
      estimated_amount: request.estimated_value?.amount ?? "",
      currency: request.estimated_value?.currency ?? "USD",
      reason: "",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const adjust = useWatch({ control: form.control, name: "adjust" });
  const mutation = useEscalateShiftRequestMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const id = (name: string) => `escalate-${name}-${request.id}`;

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const value = optionalMoney(v.estimated_amount, v.currency);
    const body: EscalateShiftRequestRequest = v.adjust
      ? { changes: { kind: v.kind, note: v.note, ...(value ? { estimated_value: value } : {}) }, reason: v.reason }
      : {};
    try {
      // INV-09: one key per submission, reused on Retry. INV-23: needs the server.
      await submit.run({ id: request.id, body }, (idempotencyKey) => mutation.mutateAsync({ shiftRequestId: request.id, body, idempotencyKey }));
      toast.success("Sent to the Project Manager");
      onDone();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["reason", "note"] }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Escalate request" className={panelClass("well", "flex flex-col gap-3")}>
      <div className="flex min-h-11 items-center gap-3">
        <Controller
          control={form.control}
          name="adjust"
          render={({ field }) => (
            <Checkbox id={id("adjust")} className="size-6" checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} />
          )}
        />
        <Label htmlFor={id("adjust")}>Change the request first</Label>
      </div>
      {adjust ? (
        <>
          <FormRow id={id("kind")} label="What is needed?" error={errors.kind?.message}>
            <NativeSelect className="w-full" {...fieldAria(id("kind"), errors.kind?.message)} {...form.register("kind")}>
              {SHIFT_REQUEST_KINDS.map((k) => (
                <NativeSelectOption key={k} value={k}>
                  {SHIFT_REQUEST_KIND_LABELS[k]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormRow>
          <FormRow id={id("note")} label="Details" error={errors.note?.message}>
            <Textarea rows={2} {...fieldAria(id("note"), errors.note?.message)} {...form.register("note")} />
          </FormRow>
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <FormRow id={id("amount")} label="Estimated value (optional)" error={errors.estimated_amount?.message}>
              <Input inputMode="decimal" {...fieldAria(id("amount"), errors.estimated_amount?.message)} {...form.register("estimated_amount")} />
            </FormRow>
            <FormRow id={id("currency")} label="Currency" error={errors.currency?.message}>
              <NativeSelect {...fieldAria(id("currency"), errors.currency?.message)} {...form.register("currency")}>
                <NativeSelectOption value="USD">USD</NativeSelectOption>
                <NativeSelectOption value="ZWG">ZWG</NativeSelectOption>
              </NativeSelect>
            </FormRow>
          </div>
          <FormRow id={id("reason")} label="Why did you change it?" error={errors.reason?.message}>
            <Textarea rows={2} {...fieldAria(id("reason"), errors.reason?.message)} {...form.register("reason")} />
          </FormRow>
        </>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Send to Project Manager"}
        </NeedsConnectionButton>
        <Button type="button" size="lg" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}
