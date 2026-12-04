import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, problemMessage, useCashRequests, useCreateCashRequestMutation, useIdempotentSubmit } from "@mine360/api-client";
import { CashRequestCard, OPEN_FOR_RECEIPTS, RequirePermission } from "@mine360/auth";
import { CashRequestForm } from "@mine360/schemas";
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
import { BanknoteIcon } from "lucide-react";
import { useForm } from "react-hook-form";
import { useTodayShift } from "../../shared/use-today-shift";

/** Request cash for one of my sections. The PM approves; the cashier releases (INV-17). */
function RequestCashForm({ sectionIds, sectionName }: { sectionIds: string[]; sectionName: (id: string) => string }) {
  const form = useForm<CashRequestForm>({
    resolver: zodResolver(CashRequestForm),
    defaultValues: { section_id: sectionIds[0] ?? "", purpose: "", amount: "", currency: "USD" },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateCashRequestMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { section_id: v.section_id, purpose: v.purpose, amount: { amount: v.amount, currency: v.currency } };
    try {
      // INV-09: one key per submission, reused on Retry. INV-23: needs the server.
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success("Cash requested. The Project Manager approves it.");
      form.reset({ section_id: v.section_id, purpose: "", amount: "", currency: v.currency });
      submit.reset();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["section_id", "purpose", "amount", "currency"] });
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate aria-label="Request cash" className={panelClass("card", "flex flex-col gap-4")}>
      <h2 className="text-lg font-medium">Request cash</h2>
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem_7rem]">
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
        <FormRow id="cash-amount" label="Amount" error={errors.amount?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria("cash-amount", errors.amount?.message, true)} {...form.register("amount")} />
        </FormRow>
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
 * Supervisor Cash (addons.md item 34): request cash, follow each request's states, and hand in
 * receipts or invoices for released cash (ADD-28). The unexplained balance is always shown (INV-17).
 */
export function CashPage() {
  const { mySectionIds, sectionName } = useTodayShift();
  const requests = useCashRequests({ limit: 100 });
  const items = requests.data?.items ?? [];
  const open = items.filter((r) => OPEN_FOR_RECEIPTS.includes(r.state));
  const others = items.filter((r) => !OPEN_FOR_RECEIPTS.includes(r.state));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Cash" description="Request cash for your sections, follow each request and hand in receipts or invoices." />
      <RequirePermission perm="cash.request">
        {mySectionIds.length > 0 ? <RequestCashForm sectionIds={mySectionIds} sectionName={sectionName} /> : null}
      </RequirePermission>
      {requests.isPending ? (
        <Skeleton className="h-64 w-full" aria-label="Loading cash requests" />
      ) : requests.isError ? (
        <ErrorState message={problemMessage(requests.error).detail} onRetry={() => void requests.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={BanknoteIcon} title="No cash requests yet" />
      ) : (
        <>
          <section aria-labelledby="cash-open" className="flex flex-col gap-3">
            <h2 id="cash-open" className="text-lg font-medium">
              Needs receipts or invoices
            </h2>
            {open.length === 0 ? <p className="text-muted-foreground">Nothing waiting for a receipt.</p> : null}
            <div className="grid gap-4 lg:grid-cols-2">
              {open.map((r) => (
                <CashRequestCard key={r.id} request={r} />
              ))}
            </div>
          </section>
          {others.length > 0 ? (
            <section aria-labelledby="cash-other" className="flex flex-col gap-3">
              <h2 id="cash-other" className="text-lg font-medium">
                Other requests
              </h2>
              <div className="grid gap-4 lg:grid-cols-2">
                {others.map((r) => (
                  <CashRequestCard key={r.id} request={r} />
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
