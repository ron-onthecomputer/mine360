import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, problemMessage, useCashRequests, useCreateCashRequestMutation, useIdempotentSubmit } from "@mine360/api-client";
import { CashRequestCard, OPEN_FOR_RECEIPTS, RequirePermission, useMe } from "@mine360/auth";
import { BUDGET_CATEGORY_LABELS } from "@mine360/domain";
import { CASH_CATEGORIES, CashRequestForm } from "@mine360/schemas";
import {
  ErrorState,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  Textarea,
  toast,
} from "@mine360/ui";
import { useForm, useWatch, type UseFormReturn } from "react-hook-form";
import { linesBody, type LinesForm } from "../lib/lines";
import { CashLinesFields } from "./cash-lines-fields";
import { useTodayShift } from "../../shared/hooks/use-today-shift";

/**
 * Request cash for a section, under a budget category (ADD-39): within the week's approved budget the
 * server approves it at once, otherwise the Boss decides. The cashier releases it (INV-17).
 */
function RequestCashForm({ sectionIds, sectionName }: { sectionIds: string[]; sectionName: (id: string) => string }) {
  const form = useForm<CashRequestForm>({
    resolver: zodResolver(CashRequestForm),
    defaultValues: { section_id: sectionIds[0] ?? "", purpose: "", supplier: "", currency: "USD", category: undefined, lines: [{ description: "", amount: "", quantity: "", unit: "" }], charges: [], fulfilment: "cash_release" },
  });
  const { errors, isSubmitting } = form.formState;
  const currency = useWatch({ control: form.control, name: "currency" });
  const mutation = useCreateCashRequestMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    // ADD-62: items and every known charge; the full total decides who approves (ADD-60).
    const body = {
      section_id: v.section_id, purpose: v.purpose, category: v.category, fulfilment: v.fulfilment,
      ...(v.supplier?.trim() ? { supplier: v.supplier.trim() } : {}), ...linesBody(v, v.currency),
    };
    try {
      // INV-09: one key per submission, reused on Retry. INV-23: needs the server.
      const saved = await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success(
        saved?.state === "approved"
          ? "Approved at once: within this week's budget."
          : saved?.approval?.required === 2
            ? "Cash requested: two different executives must approve."
            : "Cash requested: an executive decides.",
      );
      form.reset({ section_id: v.section_id, purpose: "", supplier: "", currency: v.currency, category: undefined, lines: [{ description: "", amount: "", quantity: "", unit: "" }], charges: [], fulfilment: v.fulfilment });
      submit.reset();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["section_id", "category", "purpose", "supplier", "currency", "fulfilment"] });
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate aria-label="Request cash" className={panelClass("card", "flex flex-col gap-4")}>
      <h2 className="text-lg font-medium">Request cash</h2>
      <FormRow id="cash-category" label="Budget category" error={errors.category?.message} hint="Within this week's approved budget it is approved at once. Otherwise executives decide: one up to USD 500, two different executives above. Salaries are paid through pay runs.">
        <NativeSelect className="w-full" defaultValue="" {...fieldAria("cash-category", errors.category?.message, true)} {...form.register("category")}>
          <NativeSelectOption value="" disabled>
            Choose…
          </NativeSelectOption>
          {CASH_CATEGORIES.map((c) => (
            <NativeSelectOption key={c} value={c}>
              {BUDGET_CATEGORY_LABELS[c]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
        {sectionIds.length > 1 ? (
          <FormRow id="cash-section" label="Section" error={errors.section_id?.message}>
            <NativeSelect className="w-full" {...fieldAria("cash-section", errors.section_id?.message)} {...form.register("section_id")}>
              {sectionIds.map((id) => (
                <NativeSelectOption key={id} value={id}>
                  {sectionName(id)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormRow>
        ) : (
          <p className="self-end text-sm">
            <span className="text-muted-foreground">Section: </span>
            <span className="font-semibold">{sectionName(sectionIds[0] ?? "")}</span>
          </p>
        )}
        <FormRow id="cash-currency" label="Currency" error={errors.currency?.message}>
          <NativeSelect className="w-full" {...fieldAria("cash-currency", errors.currency?.message)} {...form.register("currency")}>
            <NativeSelectOption value="USD">USD</NativeSelectOption>
            <NativeSelectOption value="ZWG">ZWG</NativeSelectOption>
          </NativeSelect>
        </FormRow>
      </div>
      <FormRow id="cash-purpose" label="What is the cash for?" error={errors.purpose?.message}>
        <Textarea rows={2} {...fieldAria("cash-purpose", errors.purpose?.message, true)} {...form.register("purpose")} />
      </FormRow>
      <FormRow id="cash-fulfilment" label="How is it paid?" error={errors.fulfilment?.message} hint="A direct purchase is paid to the supplier with a payment reference; cash is handed to a person, who brings receipts and change.">
        <NativeSelect className="w-full" {...fieldAria("cash-fulfilment", errors.fulfilment?.message, true)} {...form.register("fulfilment")}>
          <NativeSelectOption value="cash_release">Cash handed to a person</NativeSelectOption>
          <NativeSelectOption value="direct_purchase">Direct purchase: paid to the supplier</NativeSelectOption>
        </NativeSelect>
      </FormRow>
      <FormRow
        id="cash-supplier"
        label="Supplier (needed for a direct purchase)"
        error={errors.supplier?.message}
        hint="Requests to the same supplier, by you and in the same category, within 48 hours count as one purchase."
      >
        <Input autoComplete="off" {...fieldAria("cash-supplier", errors.supplier?.message)} {...form.register("supplier")} />
      </FormRow>
      <CashLinesFields form={form as unknown as UseFormReturn<LinesForm>} currency={currency} idPrefix="cash" />
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Request cash"}
        </NeedsConnectionButton>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

/**
 * My cash (ADD-37, carried over from the supervisor's Cash page): request cash, and hand in receipts
 * or invoices for cash released to me (ADD-28). The request's states and its unexplained balance
 * stay visible (INV-17). Everyone's requests are listed below, on the Cash page.
 */
export function MyCashPanel() {
  const me = useMe();
  const { mySectionIds, sectionName } = useTodayShift();
  // Cash is requested for a section even when no shift is planned today (as ADD-02).
  const sectionIds = mySectionIds.length > 0 ? mySectionIds : (me?.section_ids ?? []);
  const requests = useCashRequests({ limit: 200 });
  const mine = (requests.data?.items ?? []).filter((r) => r.requested_by_name === me?.name && OPEN_FOR_RECEIPTS.includes(r.state));
  return (
    <section aria-labelledby="my-cash-title" className="flex flex-col gap-4">
      <h2 id="my-cash-title" className="text-lg font-medium">
        My cash
      </h2>
      <RequirePermission perm="cash.request">{sectionIds.length > 0 ? <RequestCashForm sectionIds={sectionIds} sectionName={sectionName} /> : null}</RequirePermission>
      <RequirePermission perm="receipt.upload">
        <div className="flex flex-col gap-3">
          <h3 className="font-semibold">Needs my receipts or invoices</h3>
          {requests.isPending ? (
            <Skeleton className="h-32 w-full" aria-label="Loading my cash requests" />
          ) : requests.isError ? (
            <ErrorState message={problemMessage(requests.error).detail} onRetry={() => void requests.refetch()} />
          ) : mine.length === 0 ? (
            <p className="text-muted-foreground">Nothing waiting for your receipts.</p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {mine.map((r) => (
                <CashRequestCard key={r.id} request={r} />
              ))}
            </div>
          )}
        </div>
      </RequirePermission>
    </section>
  );
}
