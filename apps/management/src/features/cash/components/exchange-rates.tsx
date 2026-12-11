import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, problemMessage, useCreateExchangeRateMutation, useExchangeRates, useIdempotentSubmit } from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { formatHarare, harareToday } from "@mine360/domain";
import { ExchangeRateForm } from "@mine360/schemas";
import { ErrorState, fieldAria, FormRow, Input, NeedsConnectionButton, SaveStateIndicator, SectionCard, Skeleton, toast } from "@mine360/ui";
import { ArrowLeftRightIcon } from "lucide-react";
import { useForm } from "react-hook-form";

function RateForm() {
  const form = useForm<ExchangeRateForm>({
    resolver: zodResolver(ExchangeRateForm),
    defaultValues: { date: harareToday(), zwg_per_usd: "", source: "RBZ interbank mid rate (daily sheet)" },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateExchangeRateMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    try {
      // INV-09: one key per submission, reused on Retry.
      await submit.run(v, (idempotencyKey) => mutation.mutateAsync({ body: v, idempotencyKey }));
      toast.success(`Rate recorded: ${v.zwg_per_usd} ZWG per USD for ${v.date}`);
      form.reset({ ...v, zwg_per_usd: "" });
      submit.reset();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["date", "zwg_per_usd", "source"] });
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate aria-label="Record the day's rate" className="grid items-end gap-3 sm:grid-cols-[10rem_10rem_1fr_auto]">
      <FormRow id="fx-date" label="Day" error={errors.date?.message}>
        <Input type="date" max={harareToday()} {...fieldAria("fx-date", errors.date?.message, true)} {...form.register("date")} />
      </FormRow>
      <FormRow id="fx-rate" label="ZWG per USD" error={errors.zwg_per_usd?.message}>
        <Input inputMode="decimal" autoComplete="off" {...fieldAria("fx-rate", errors.zwg_per_usd?.message, true)} {...form.register("zwg_per_usd")} />
      </FormRow>
      <FormRow id="fx-source" label="Source" error={errors.source?.message}>
        <Input autoComplete="off" {...fieldAria("fx-source", errors.source?.message, true)} {...form.register("source")} />
      </FormRow>
      <div className="flex items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Record rate"}
        </NeedsConnectionButton>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

/**
 * ADD-62a: the RBZ interbank mid rate used to judge ZWG requests in USD. A ZWG request with no rate
 * for its day or the 6 days before cannot be approved. The cashier or an executive records it.
 */
export function ExchangeRatesPanel() {
  const rates = useExchangeRates({ limit: 5 });
  const canRecord = usePermission(["cash.release", "budget.approve"]);
  const latest = rates.data?.items[0];
  return (
    <SectionCard
      title="ZWG rate"
      icon={ArrowLeftRightIcon}
      description="ZWG requests are judged in USD at the RBZ interbank mid rate for their day (or up to 6 days before)."
    >
      {rates.isPending ? (
        <Skeleton className="h-10 w-full" />
      ) : rates.error ? (
        <ErrorState message={problemMessage(rates.error).detail} onRetry={() => void rates.refetch()} />
      ) : latest ? (
        <p className="text-sm">
          Latest: <span className="font-semibold tabular-nums">{latest.zwg_per_usd} ZWG per USD</span> for {latest.date} ({latest.source}), recorded by{" "}
          {latest.recorded_by_name}, {formatHarare(latest.recorded_at)}.
        </p>
      ) : (
        <p className="text-sm font-semibold">No rate recorded: ZWG requests cannot be approved until one is.</p>
      )}
      {canRecord ? <RateForm /> : null}
    </SectionCard>
  );
}
