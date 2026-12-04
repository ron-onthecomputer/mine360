import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useCreateFuelCountMutation, useIdempotentSubmit } from "@mine360/api-client";
import { formatQty, harareLocalToIso, harareNowLocal } from "@mine360/domain";
import { FuelCountForm, type CreateFuelCountRequest, type FuelCountFormValues, type FuelTank } from "@mine360/schemas";
import { Button, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, SaveStateIndicator, toast } from "@mine360/ui";
import { useEffect, useState } from "react";
import { useForm, useWatch, type FieldPath } from "react-hook-form";

const FIELDS: FieldPath<FuelCountForm>[] = ["tank_id", "litres", "counted_at"];

export interface CountFormProps {
  tanks: readonly FuelTank[];
  onDone: () => void;
}

/** A physical dip count. The server records any difference from the book as a count adjustment. */
export function CountForm({ tanks, onDone }: CountFormProps) {
  const first = tanks[0];
  const form = useForm<FuelCountForm, unknown, FuelCountFormValues>({
    resolver: zodResolver(FuelCountForm),
    defaultValues: { tank_id: first?.id ?? "", litres: Number.NaN, counted_at: harareNowLocal(), capacity_l: first?.capacity_l, now: harareNowLocal() },
  });
  const { errors, isSubmitting } = form.formState;
  const tankId = useWatch({ control: form.control, name: "tank_id" });
  const tank = tanks.find((t) => t.id === tankId);
  useEffect(() => {
    form.setValue("capacity_l", tank?.capacity_l);
  }, [form, tank]);
  const mutation = useCreateFuelCountMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body: CreateFuelCountRequest = { tank_id: v.tank_id, litres: v.litres, counted_at: harareLocalToIso(v.counted_at) };
    try {
      const updated = await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success(`Count saved for ${updated.name}. Any difference from the book is in the ledger as a count adjustment.`);
      onDone();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: FIELDS }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Record a dip count">
      <FormRow
        id="fuel-count-tank"
        label="Tank"
        error={errors.tank_id?.message}
        hint={tank ? `Book balance now ${formatQty(tank.book_balance_l, "L")}` : undefined}
      >
        <NativeSelect className="w-full" {...fieldAria("fuel-count-tank", errors.tank_id?.message, !!tank)} {...form.register("tank_id")}>
          {tanks.map((t) => (
            <NativeSelectOption key={t.id} value={t.id}>
              {t.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow id="fuel-count-litres" label="Litres counted (L)" error={errors.litres?.message}>
          <Input type="number" step="any" min={0} inputMode="decimal" {...fieldAria("fuel-count-litres", errors.litres?.message)} {...form.register("litres", { valueAsNumber: true })} />
        </FormRow>
        <FormRow id="fuel-count-at" label="Counted at" error={errors.counted_at?.message} hint="Africa/Harare time">
          <Input type="datetime-local" {...fieldAria("fuel-count-at", errors.counted_at?.message, true)} {...form.register("counted_at")} />
        </FormRow>
      </div>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Retry saving" : "Save count"}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}
