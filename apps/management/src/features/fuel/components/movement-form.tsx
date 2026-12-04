import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useCreateFuelMovementMutation, useIdempotentSubmit } from "@mine360/api-client";
import { formatQty, harareLocalToIso, harareNowLocal } from "@mine360/domain";
import {
  FuelMovementForm,
  type CreateFuelMovementRequest,
  type Equipment,
  type FuelMovementFormValues,
  type FuelTank,
} from "@mine360/schemas";
import { Button, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, SaveStateIndicator, toast } from "@mine360/ui";
import { useEffect, useState } from "react";
import { useForm, useWatch, type FieldPath } from "react-hook-form";

const FIELDS: FieldPath<FuelMovementForm>[] = ["tank_id", "litres", "equipment_id", "occurred_at", "evidence", "level_after_l"];

export interface MovementFormProps {
  kind: "delivery" | "issue";
  tanks: readonly FuelTank[];
  machines: readonly Equipment[];
  onDone: () => void;
}

/** A delivery into a tank, or an issue from it to a named machine (INV-18: the official ledger). */
export function MovementForm({ kind, tanks, machines, onDone }: MovementFormProps) {
  const first = tanks[0];
  const form = useForm<FuelMovementForm, unknown, FuelMovementFormValues>({
    resolver: zodResolver(FuelMovementForm),
    defaultValues: {
      kind,
      tank_id: first?.id ?? "",
      litres: Number.NaN,
      equipment_id: "",
      occurred_at: harareNowLocal(),
      evidence: "",
      level_after_l: Number.NaN,
      book_balance_l: first?.book_balance_l,
      capacity_l: first?.capacity_l,
      now: harareNowLocal(),
    },
  });
  const { errors, isSubmitting } = form.formState;
  const tankId = useWatch({ control: form.control, name: "tank_id" });
  const tank = tanks.find((t) => t.id === tankId);
  useEffect(() => {
    form.setValue("book_balance_l", tank?.book_balance_l);
    form.setValue("capacity_l", tank?.capacity_l);
  }, [form, tank]);

  const mutation = useCreateFuelMovementMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const id = (name: string) => `fuel-${kind}-${name}`;
  const err = (name: FieldPath<FuelMovementForm>) => (errors as Record<string, { message?: string } | undefined>)[name]?.message;

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body: CreateFuelMovementRequest = {
      tank_id: v.tank_id,
      kind: v.kind,
      litres: v.litres,
      occurred_at: harareLocalToIso(v.occurred_at),
      ...(v.kind === "issue" && v.equipment_id ? { equipment_id: v.equipment_id } : {}),
      ...(v.evidence ? { evidence: v.evidence } : {}),
      ...(v.kind === "issue" && v.level_after_l !== undefined ? { level_after_l: v.level_after_l } : {}),
    };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      const machine = machines.find((m) => m.id === v.equipment_id)?.code;
      toast.success(kind === "issue" ? `Issue of ${formatQty(v.litres, "L")} to ${machine ?? "the machine"} saved` : `Delivery of ${formatQty(v.litres, "L")} saved`);
      onDone();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: FIELDS }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label={kind === "issue" ? "Record a fuel issue" : "Record a fuel delivery"}>
      <FormRow id={id("tank")} label={kind === "issue" ? "From tank" : "Into tank"} error={err("tank_id")} hint={tank ? `Book balance ${formatQty(tank.book_balance_l, "L")} of ${formatQty(tank.capacity_l, "L")}` : undefined}>
        <NativeSelect className="w-full" {...fieldAria(id("tank"), err("tank_id"), !!tank)} {...form.register("tank_id")}>
          {tanks.map((t) => (
            <NativeSelectOption key={t.id} value={t.id}>
              {t.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      {kind === "issue" ? (
        <FormRow id={id("machine")} label="Machine receiving the fuel" error={err("equipment_id")}>
          <NativeSelect className="w-full" {...fieldAria(id("machine"), err("equipment_id"))} {...form.register("equipment_id")}>
            <NativeSelectOption value="">Choose a machine</NativeSelectOption>
            {machines.map((m) => (
              <NativeSelectOption key={m.id} value={m.id}>
                {m.code}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow id={id("litres")} label={kind === "issue" ? "Litres issued (L)" : "Litres delivered (L)"} error={err("litres")}>
          <Input type="number" step="any" min={0} inputMode="decimal" {...fieldAria(id("litres"), err("litres"))} {...form.register("litres", { valueAsNumber: true })} />
        </FormRow>
        <FormRow id={id("at")} label={kind === "issue" ? "Issued at" : "Delivered at"} error={err("occurred_at")} hint="Africa/Harare time">
          <Input type="datetime-local" {...fieldAria(id("at"), err("occurred_at"), true)} {...form.register("occurred_at")} />
        </FormRow>
      </div>
      {kind === "issue" ? (
        <FormRow
          id={id("level")}
          label="Machine's tank level after the issue (L) — optional"
          error={err("level_after_l")}
          hint="Read from the gauge or dipstick. It makes the next-refill and output estimate more accurate."
        >
          <Input type="number" step="any" min={0} inputMode="decimal" {...fieldAria(id("level"), err("level_after_l"))} {...form.register("level_after_l", { valueAsNumber: true })} />
        </FormRow>
      ) : null}
      <FormRow
        id={id("evidence")}
        label={kind === "issue" ? "Issue slip number — optional" : "Delivery note number — optional"}
        error={err("evidence")}
      >
        <Input {...fieldAria(id("evidence"), err("evidence"))} {...form.register("evidence")} />
      </FormRow>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Retry saving" : kind === "issue" ? "Save issue" : "Save delivery"}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}
