import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, problemMessage, useCreateShiftRequestMutation, useIdempotentSubmit, useShiftRequests } from "@mine360/api-client";
import { RequirePermission, useMe } from "@mine360/auth";
import { SHIFT_REQUEST_KIND_LABELS } from "@mine360/domain";
import { optionalMoney, SHIFT_REQUEST_KINDS, ShiftRequestForm, type CreateShiftRequestRequest, type ShiftRequestFormValues } from "@mine360/schemas";
import {
  CHOICE_TILE_CLASS,
  cn,
  EmptyState,
  ErrorState,
  fieldAria,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  RadioGroup,
  RadioGroupItem,
  SaveStateIndicator,
  ShiftRequestCard,
  Skeleton,
  Textarea,
  toast,
} from "@mine360/ui";
import { ClipboardListIcon } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { ReceiptsSection } from "../../receipts/pages/receipts-page";

/** Request food, PPE, tools, equipment or assistance for myself (SCP-09). Needs the server (INV-23). */
function NewRequestForm({ sectionId }: { sectionId: string }) {
  const form = useForm<ShiftRequestForm, unknown, ShiftRequestFormValues>({
    resolver: zodResolver(ShiftRequestForm),
    defaultValues: { section_id: sectionId, kind: undefined, for_employee_id: "", note: "", estimated_amount: "", currency: "USD", needs_employee: false },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateShiftRequestMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const value = optionalMoney(v.estimated_amount, v.currency);
    const body: CreateShiftRequestRequest = { section_id: v.section_id, kind: v.kind, note: v.note, ...(value ? { estimated_value: value } : {}) };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success("Request sent to your supervisor");
      submit.reset();
      form.reset({ section_id: sectionId, kind: undefined, for_employee_id: "", note: "", estimated_amount: "", currency: "USD", needs_employee: false });
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["kind", "note", "estimated_amount"] }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate aria-label="New request" className={panelClass("card", "flex flex-col gap-4")}>
      <FieldSet data-invalid={errors.kind ? true : undefined}>
        <FieldLegend className="text-sm font-semibold">What do you need?</FieldLegend>
        <Controller
          control={form.control}
          name="kind"
          render={({ field }) => (
            <RadioGroup
              value={field.value ?? ""}
              onValueChange={field.onChange}
              aria-invalid={errors.kind ? true : undefined}
              aria-describedby={errors.kind ? "request-kind-error" : undefined}
              className="grid grid-cols-2 gap-2"
            >
              {SHIFT_REQUEST_KINDS.map((k) => (
                <FieldLabel
                  key={k}
                  htmlFor={`request-kind-${k}`}
                  className={cn(CHOICE_TILE_CLASS, "min-h-control-lg text-base")}
                >
                  <RadioGroupItem id={`request-kind-${k}`} value={k} />
                  {SHIFT_REQUEST_KIND_LABELS[k]}
                </FieldLabel>
              ))}
            </RadioGroup>
          )}
        />
        {errors.kind ? (
          <p id="request-kind-error" role="alert" className="text-sm text-destructive">
            {errors.kind.message}
          </p>
        ) : null}
      </FieldSet>
      <FormRow id="request-note" label="Tell us more (what, size, how many)" error={errors.note?.message}>
        <Textarea rows={3} {...fieldAria("request-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <div className="grid grid-cols-[1fr_auto] gap-3">
        <FormRow id="request-amount" label="Estimated value (optional)" error={errors.estimated_amount?.message}>
          <Input inputMode="decimal" placeholder="e.g. 40.00" {...fieldAria("request-amount", errors.estimated_amount?.message)} {...form.register("estimated_amount")} />
        </FormRow>
        <FormRow id="request-currency" label="Currency" error={errors.currency?.message}>
          <NativeSelect {...fieldAria("request-currency", errors.currency?.message)} {...form.register("currency")}>
            <NativeSelectOption value="USD">USD</NativeSelectOption>
            <NativeSelectOption value="ZWG">ZWG</NativeSelectOption>
          </NativeSelect>
        </FormRow>
      </div>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Send request"}
        </NeedsConnectionButton>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

/** Requests: food, PPE, tools or help for me, plus receipts for cash released to me. */
export function RequestsPage() {
  const me = useMe();
  const requests = useShiftRequests({ limit: 50 });
  const sectionId = me?.section_ids[0];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Requests" description="Ask for food, PPE, tools or help, and hand in receipts." />
      <RequirePermission perm="request.create">
        {sectionId ? <NewRequestForm sectionId={sectionId} /> : null}
        <section aria-labelledby="my-requests-title" className="flex flex-col gap-3">
          <h2 id="my-requests-title" className="text-lg font-medium">
            My requests
          </h2>
          {requests.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : requests.error ? (
            <ErrorState title={problemMessage(requests.error).title} message={problemMessage(requests.error).detail} onRetry={() => void requests.refetch()} />
          ) : requests.data.items.length === 0 ? (
            <EmptyState icon={ClipboardListIcon} title="No requests yet" />
          ) : (
            <ul className="flex flex-col gap-3" aria-label="My requests">
              {requests.data.items.map((r) => (
                <ShiftRequestCard key={r.id} request={r} />
              ))}
            </ul>
          )}
        </section>
      </RequirePermission>
      <RequirePermission perm="receipt.upload">
        <section id="receipts" aria-labelledby="receipts-title" className="flex flex-col gap-3">
          <h2 id="receipts-title" className="text-lg font-medium">
            Cash and receipts
          </h2>
          <ReceiptsSection />
        </section>
      </RequirePermission>
    </div>
  );
}
