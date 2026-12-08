import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useCreateMaterialRecordMutation, useIdempotentSubmit, useStockpiles } from "@mine360/api-client";
import { formatHarare, formatQty, harareLocalToIso, harareNowLocal, harareToday, ORE_GRADE_LABEL_TEXT, STAGE_LABELS } from "@mine360/domain";
import {
  MATERIAL_STAGES,
  MaterialRecordForm,
  type CreateMaterialRecordRequest,
  type MaterialRecord,
  type MaterialRecordFormValues,
  type MaterialUnit,
} from "@mine360/schemas";
import { Button, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, SaveStateIndicator, toast } from "@mine360/ui";
import { useEffect, useState } from "react";
import { useForm, useWatch, type FieldPath } from "react-hook-form";

const FIELDS: FieldPath<MaterialRecordForm>[] = [
  "stage",
  "quantity",
  "unit",
  "method",
  "from_section",
  "to_section",
  "linked_from_id",
  "occurred_at",
  "reporting_period",
  "pile_id",
];

const UNIT_LABEL: Record<MaterialUnit, string> = { t: "t", m3: "m³", g: "g" };
const unitsFor = (stage: MaterialRecord["stage"]): MaterialUnit[] => (stage === "gold_recovered" ? ["g"] : ["t", "m3"]);

export interface MaterialRecordFormProps {
  /** Records the new one may be linked to (only earlier stages are offered). */
  records: readonly MaterialRecord[];
  onDone: () => void;
}

/** One material record for one stage (INV-16). The confirmer is the signed-in user. */
export function MaterialRecordFormView({ records, onDone }: MaterialRecordFormProps) {
  const form = useForm<MaterialRecordForm, unknown, MaterialRecordFormValues>({
    resolver: zodResolver(MaterialRecordForm),
    defaultValues: {
      stage: "stockpiled",
      quantity: Number.NaN,
      unit: "t",
      method: "",
      from_section: "",
      to_section: "",
      linked_from_id: "",
      occurred_at: harareNowLocal(),
      reporting_period: harareToday(),
      now: harareNowLocal(),
      pile_id: "",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const stage = useWatch({ control: form.control, name: "stage" });
  const unit = useWatch({ control: form.control, name: "unit" });
  const units = unitsFor(stage);
  useEffect(() => {
    if (!unitsFor(stage).includes(form.getValues("unit"))) form.setValue("unit", unitsFor(stage)[0] ?? "t");
    form.setValue("linked_from_id", "");
  }, [form, stage]);
  const earlier = records.filter((r) => MATERIAL_STAGES.indexOf(r.stage) < MATERIAL_STAGES.indexOf(stage));

  // ADD-45: a stockpiled record names its pile; a plant-fed one the pile it came from.
  const piles = (useStockpiles({ limit: 100 }).data?.items ?? []).filter((p) => p.active);
  const mutation = useCreateMaterialRecordMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const err = (name: FieldPath<MaterialRecordForm>) => (errors as Record<string, { message?: string } | undefined>)[name]?.message;

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body: CreateMaterialRecordRequest = {
      stage: v.stage,
      quantity: v.quantity,
      unit: v.unit,
      method: v.method,
      occurred_at: harareLocalToIso(v.occurred_at),
      reporting_period: v.reporting_period,
      ...(v.from_section ? { from_section: v.from_section } : {}),
      ...(v.to_section ? { to_section: v.to_section } : {}),
      ...(v.linked_from_id ? { linked_from_id: v.linked_from_id } : {}),
      ...(v.pile_id && (v.stage === "stockpiled" || v.stage === "plant_fed") ? { pile_id: v.pile_id } : {}),
    };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success(`${STAGE_LABELS[v.stage]}: ${formatQty(v.quantity, v.unit)} recorded`);
      onDone();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: FIELDS }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Add a material record">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow id="mr-stage" label="Stage" error={err("stage")}>
          <NativeSelect className="w-full" {...fieldAria("mr-stage", err("stage"))} {...form.register("stage")}>
            {MATERIAL_STAGES.map((s) => (
              <NativeSelectOption key={s} value={s}>
                {STAGE_LABELS[s]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id="mr-unit" label="Unit" error={err("unit")} hint={stage === "gold_recovered" ? "Gold is weighed in grams." : undefined}>
          <NativeSelect className="w-full" {...fieldAria("mr-unit", err("unit"), stage === "gold_recovered")} {...form.register("unit")}>
            {units.map((u) => (
              <NativeSelectOption key={u} value={u}>
                {UNIT_LABEL[u]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id="mr-quantity" label={`Quantity (${UNIT_LABEL[unit]})`} error={err("quantity")}>
          <Input type="number" step="any" min={0} inputMode="decimal" {...fieldAria("mr-quantity", err("quantity"))} {...form.register("quantity", { valueAsNumber: true })} />
        </FormRow>
        <FormRow id="mr-at" label="Measured at" error={err("occurred_at")} hint="Africa/Harare time">
          <Input type="datetime-local" {...fieldAria("mr-at", err("occurred_at"), true)} {...form.register("occurred_at")} />
        </FormRow>
      </div>
      {stage === "stockpiled" || stage === "plant_fed" ? (
        <FormRow id="mr-pile" label={stage === "stockpiled" ? "Pile it went to" : "Pile it came from"} error={err("pile_id")}>
          <NativeSelect className="w-full" {...fieldAria("mr-pile", err("pile_id"), true)} {...form.register("pile_id")}>
            <NativeSelectOption value="">Choose…</NativeSelectOption>
            {piles.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.name} · {ORE_GRADE_LABEL_TEXT[p.grade]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
      ) : null}
      <FormRow id="mr-method" label="How it was measured" error={err("method")} hint="e.g. weighbridge tickets, plant feed log, smelt house scale (sealed)">
        <Input {...fieldAria("mr-method", err("method"), true)} {...form.register("method")} />
      </FormRow>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow id="mr-from" label="From — optional" error={err("from_section")}>
          <Input {...fieldAria("mr-from", err("from_section"))} {...form.register("from_section")} />
        </FormRow>
        <FormRow id="mr-to" label="To — optional" error={err("to_section")}>
          <Input {...fieldAria("mr-to", err("to_section"))} {...form.register("to_section")} />
        </FormRow>
        <FormRow id="mr-linked" label="Comes from (earlier record) — optional" error={err("linked_from_id")}>
          <NativeSelect className="w-full" {...fieldAria("mr-linked", err("linked_from_id"))} {...form.register("linked_from_id")}>
            <NativeSelectOption value="">Not linked</NativeSelectOption>
            {earlier.map((r) => (
              <NativeSelectOption key={r.id} value={r.id}>
                {`${STAGE_LABELS[r.stage]} · ${formatQty(r.quantity, r.unit) ?? ""} · ${formatHarare(r.occurred_at)}`}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id="mr-period" label="Reporting day" error={err("reporting_period")}>
          <Input type="date" max={harareToday()} {...fieldAria("mr-period", err("reporting_period"))} {...form.register("reporting_period")} />
        </FormRow>
      </div>
      <p className="text-sm text-muted-foreground">Confirmed by you when saved.</p>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Retry saving" : "Save record"}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}
