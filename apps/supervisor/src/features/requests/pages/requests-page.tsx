import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, problemMessage, useAttendance, useCreateShiftRequestMutation, useIdempotentSubmit, useShiftRequests } from "@mine360/api-client";
import { RequirePermission, useMe } from "@mine360/auth";
import { SHIFT_REQUEST_KIND_LABELS } from "@mine360/domain";
import { compressPhoto } from "@mine360/offline";
import { optionalMoney, SHIFT_REQUEST_KINDS, ShiftRequestForm, type CreateShiftRequestRequest, type ShiftRequestFormValues } from "@mine360/schemas";
import {
  Button,
  buttonVariants,
  cn,
  EmptyState,
  ErrorState,
  fieldAria,
  FormRow,
  Input,
  Label,
  MEDIA_CLASS,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  SaveStateIndicator,
  ShiftRequestCard,
  Skeleton,
  Textarea,
  toast,
} from "@mine360/ui";
import { CameraIcon, ClipboardListIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useForm, useWatch, type FieldPath } from "react-hook-form";
import { useTodayShift } from "../../shared/use-today-shift";
import { RequestDecision } from "../components/request-decision";

const FIELDS: FieldPath<ShiftRequestForm>[] = ["section_id", "kind", "for_employee_id", "note", "estimated_amount"];

/** A supervisor's food / PPE / tools / equipment / assistance request for the crew (SCP-09). */
function NewRequestForm({ sectionIds, sectionName, shiftId }: { sectionIds: string[]; sectionName: (id: string) => string; shiftId: string | null }) {
  const crew = useAttendance(shiftId ?? "", { limit: 200 }, { enabled: Boolean(shiftId) });
  const form = useForm<ShiftRequestForm, unknown, ShiftRequestFormValues>({
    resolver: zodResolver(ShiftRequestForm),
    defaultValues: { section_id: sectionIds[0] ?? "", kind: undefined, for_employee_id: "", note: "", estimated_amount: "", currency: "USD", needs_employee: false },
  });
  const { errors, isSubmitting } = form.formState;
  const photo = useWatch({ control: form.control, name: "photo" });
  const mutation = useCreateShiftRequestMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    try {
      form.setValue("photo", (await compressPhoto(file)).dataUrl, { shouldValidate: true });
    } catch {
      toast.error("The photo could not be added.");
    } finally {
      setPhotoBusy(false);
    }
  };

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const value = optionalMoney(v.estimated_amount, v.currency);
    const body: CreateShiftRequestRequest = {
      ...(value ? { estimated_value: value } : {}),
      section_id: v.section_id,
      kind: v.kind,
      note: v.note,
      ...(v.for_employee_id ? { for_employee_id: v.for_employee_id } : {}),
      ...(v.photo ? { photo: v.photo } : {}),
    };
    try {
      // INV-23: requests need the server; INV-09: one key per submission, reused on Retry.
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success("Request sent");
      submit.reset();
      form.reset({ section_id: v.section_id, kind: undefined, for_employee_id: "", note: "", estimated_amount: "", currency: "USD", needs_employee: false, photo: undefined });
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: FIELDS }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className={panelClass("card", "flex flex-col gap-4")} aria-label="New request">
      {sectionIds.length !== 1 ? (
        <FormRow id="request-section" label="Section" error={errors.section_id?.message}>
          <NativeSelect className="w-full" {...fieldAria("request-section", errors.section_id?.message)} {...form.register("section_id")}>
            {sectionIds.map((id) => (
              <NativeSelectOption key={id} value={id}>
                {sectionName(id)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
      ) : null}
      <FormRow id="request-kind" label="What is needed?" error={errors.kind?.message}>
        <NativeSelect className="w-full" {...fieldAria("request-kind", errors.kind?.message)} {...form.register("kind")}>
          <NativeSelectOption value="">Choose…</NativeSelectOption>
          {SHIFT_REQUEST_KINDS.map((k) => (
            <NativeSelectOption key={k} value={k}>
              {SHIFT_REQUEST_KIND_LABELS[k]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      <FormRow id="request-for" label="Who is it for?" error={errors.for_employee_id?.message}>
        <NativeSelect className="w-full" {...fieldAria("request-for", errors.for_employee_id?.message)} {...form.register("for_employee_id")}>
          <NativeSelectOption value="">The whole crew</NativeSelectOption>
          {(crew.data?.items ?? []).map((a) => (
            <NativeSelectOption key={a.employee.id} value={a.employee.id}>
              {a.employee.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      <FormRow id="request-note" label="Details (what, how many, by when)" error={errors.note?.message}>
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
      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold">Photo or evidence (optional)</span>
        {photo ? (
          <div className="flex items-start gap-3">
            <img src={photo} alt="Evidence to send with the request" className={cn("h-24 w-auto", MEDIA_CLASS)} />
            <Button type="button" variant="outline" size="lg" onClick={() => form.setValue("photo", undefined)}>
              <XIcon aria-hidden="true" />
              Remove photo
            </Button>
          </div>
        ) : (
          <Label htmlFor="request-photo" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-fit cursor-pointer focus-within:ring-3 focus-within:ring-ring")}>
            {photoBusy ? <LoaderCircleIcon aria-hidden="true" className="size-5 animate-spin" /> : <CameraIcon aria-hidden="true" className="size-5" />}
            {photoBusy ? "Preparing photo…" : "Take or choose a photo"}
            <input
              id="request-photo"
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(e) => {
                void onPhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </Label>
        )}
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

/** Shift requests: submit for the crew, and decide what the crew asked for (SCP-09). */
export function RequestsPage() {
  const { shift, mySectionIds, sectionName, isPending } = useTodayShift();
  const me = useMe();
  // ADD-02: crew requests do not depend on a planned shift; fall back to the supervisor's own sections.
  const sectionIds = mySectionIds.length > 0 ? mySectionIds : (me?.section_ids ?? []);
  const requests = useShiftRequests({ limit: 100 });
  const items = requests.data?.items ?? [];
  const waiting = items.filter((r) => r.state === "open" || r.state === "escalated" || r.state === "approved");
  const decided = items.filter((r) => r.state === "rejected" || r.state === "fulfilled");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Requests" description="Food, PPE, tools, equipment, assistance and anything else for your crew. The Project Manager approves what you escalate." />
      <RequirePermission perm="request.create">
        {isPending ? <Skeleton className="h-64 w-full" /> : <NewRequestForm sectionIds={sectionIds} sectionName={sectionName} shiftId={shift?.id ?? null} />}
      </RequirePermission>
      <section aria-labelledby="open-requests-title" className="flex flex-col gap-3">
        <h2 id="open-requests-title" className="text-lg font-medium">
          Open requests
        </h2>
        {requests.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : requests.error ? (
          <ErrorState title={problemMessage(requests.error).title} message={problemMessage(requests.error).detail} onRetry={() => void requests.refetch()} />
        ) : waiting.length === 0 ? (
          <EmptyState icon={ClipboardListIcon} title="No open requests" />
        ) : (
          <ul className="flex flex-col gap-3" aria-label="Open requests">
            {waiting.map((r) => (
              <ShiftRequestCard key={r.id} request={r} sectionName={sectionName(r.section_id)}>
                <RequirePermission perm="request.escalate">
                  <RequestDecision request={r} />
                </RequirePermission>
              </ShiftRequestCard>
            ))}
          </ul>
        )}
      </section>
      {decided.length > 0 ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">Decided requests ({decided.length})</summary>
          <ul className="flex flex-col gap-3">
            {decided.map((r) => (
              <ShiftRequestCard key={r.id} request={r} sectionName={sectionName(r.section_id)} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
