import { zodResolver } from "@hookform/resolvers/zod";
import { useActionSubmit, useAddHireOvertimeTermsMutation } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare, formatMoney, harareToday } from "@mine360/domain";
import { OvertimeTermsForm, type HireAgreement, type HireOvertimeTerms } from "@mine360/schemas";
import { Button, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, panelClass, SaveStateIndicator, toast } from "@mine360/ui";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";

const ROUNDING: Record<HireOvertimeTerms["rounding"], string> = { none: "not rounded", quarter_hour: "rounded up to the quarter hour", half_hour: "rounded up to the half hour", hour: "rounded up to the hour" };
const BASIS: Record<HireOvertimeTerms["hours_basis"], string> = { working: "working hours", chargeable: "chargeable hours (working + charged standby and breakdown)" };

function TermsForm({ agreement, onDone }: { agreement: HireAgreement; onDone: () => void }) {
  const form = useForm<OvertimeTermsForm>({
    resolver: zodResolver(OvertimeTermsForm),
    defaultValues: { effective_from: harareToday() < agreement.starts_on ? agreement.starts_on : harareToday(), included_hours_per_day: "", hours_basis: "chargeable", pay_as: "multiplier", multiplier: "", overtime_rate: "", rounding: "none", note: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const payAs = useWatch({ control: form.control, name: "pay_as" });
  const mutation = useAddHireOvertimeTermsMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["effective_from", "included_hours_per_day", "hours_basis", "multiplier", "overtime_rate", "rounding", "note"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      effective_from: v.effective_from, included_hours_per_day: Number(v.included_hours_per_day), hours_basis: v.hours_basis, rounding: v.rounding,
      ...(v.pay_as === "multiplier" ? { multiplier: Number(v.multiplier) } : { overtime_rate: v.overtime_rate }),
      ...(v.note ? { note: v.note } : {}),
    };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ agreementId: agreement.id, body, idempotencyKey }))) {
      toast.success("Overtime terms saved: days from then on are charged with them");
      onDone();
    }
  });
  const id = `ot-${agreement.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Overtime terms" className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <p className="text-sm">From the agreement: hours beyond the included hours a day are overtime. Earlier days keep the terms they had.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormRow id={`${id}-from`} label="From" error={errors.effective_from?.message}>
          <Input type="date" {...fieldAria(`${id}-from`, errors.effective_from?.message, true)} {...form.register("effective_from")} />
        </FormRow>
        <FormRow id={`${id}-incl`} label="Included hours a day (h)" error={errors.included_hours_per_day?.message}>
          <Input inputMode="decimal" {...fieldAria(`${id}-incl`, errors.included_hours_per_day?.message, true)} {...form.register("included_hours_per_day")} />
        </FormRow>
        <FormRow id={`${id}-basis`} label="Counted on" error={errors.hours_basis?.message}>
          <NativeSelect className="w-full" {...fieldAria(`${id}-basis`, errors.hours_basis?.message, true)} {...form.register("hours_basis")}>
            <NativeSelectOption value="chargeable">Chargeable hours</NativeSelectOption>
            <NativeSelectOption value="working">Working hours only</NativeSelectOption>
          </NativeSelect>
        </FormRow>
        <FormRow id={`${id}-payas`} label="Overtime is paid" error={errors.pay_as?.message}>
          <NativeSelect className="w-full" {...fieldAria(`${id}-payas`, errors.pay_as?.message, true)} {...form.register("pay_as")}>
            <NativeSelectOption value="multiplier">As a multiple of the hourly rate</NativeSelectOption>
            <NativeSelectOption value="rate">At its own rate an hour</NativeSelectOption>
          </NativeSelect>
        </FormRow>
        {payAs === "multiplier" ? (
          <FormRow id={`${id}-mult`} label="Multiple (e.g. 1.5)" error={errors.multiplier?.message}>
            <Input inputMode="decimal" {...fieldAria(`${id}-mult`, errors.multiplier?.message, true)} {...form.register("multiplier")} />
          </FormRow>
        ) : (
          <FormRow id={`${id}-rate`} label={`Overtime rate (${agreement.rate.currency} an hour)`} error={errors.overtime_rate?.message}>
            <Input inputMode="decimal" {...fieldAria(`${id}-rate`, errors.overtime_rate?.message, true)} {...form.register("overtime_rate")} />
          </FormRow>
        )}
        <FormRow id={`${id}-round`} label="Rounding" error={errors.rounding?.message}>
          <NativeSelect className="w-full" {...fieldAria(`${id}-round`, errors.rounding?.message, true)} {...form.register("rounding")}>
            <NativeSelectOption value="none">Not rounded</NativeSelectOption>
            <NativeSelectOption value="quarter_hour">Up to the quarter hour</NativeSelectOption>
            <NativeSelectOption value="half_hour">Up to the half hour</NativeSelectOption>
            <NativeSelectOption value="hour">Up to the hour</NativeSelectOption>
          </NativeSelect>
        </FormRow>
      </div>
      <FormRow id={`${id}-note`} label="Where it is in the agreement (optional)" error={errors.note?.message}>
        <Input autoComplete="off" {...fieldAria(`${id}-note`, errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Save the overtime terms
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

/** additions.md §L (CQ-86): the agreement's structured overtime terms, newest last; no universal rule. */
export function OvertimeTermsPanel({ agreement, terms }: { agreement: HireAgreement; terms: readonly HireOvertimeTerms[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <section aria-label="Overtime terms" className="flex flex-col gap-2 text-sm">
      <p className="font-semibold">Overtime terms</p>
      {terms.length === 0 ? (
        <p>Not configured: no overtime is charged until the agreement's terms are entered.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {terms.map((t) => (
            <li key={t.id}>
              From {t.effective_from}: beyond {t.included_hours_per_day} h a day of {BASIS[t.hours_basis]}, at{" "}
              {t.overtime_rate ? `${formatMoney(t.overtime_rate)} an hour` : `${t.multiplier ?? ""} × the hourly rate`}, {ROUNDING[t.rounding]}
              {t.note ? ` — ${t.note}` : ""} <span className="text-muted-foreground">(by {t.recorded_by_name}, {formatHarare(t.recorded_at)})</span>
            </li>
          ))}
        </ul>
      )}
      {agreement.status === "active" ? (
        adding ? (
          <TermsForm agreement={agreement} onDone={() => setAdding(false)} />
        ) : agreement.rate_basis !== "other" ? (
          <RequirePermission perm="equipment.register.edit">
            <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setAdding(true)}>
              {terms.length === 0 ? "Enter the overtime terms" : "New overtime terms from a date"}
            </Button>
          </RequirePermission>
        ) : null
      ) : null}
    </section>
  );
}
