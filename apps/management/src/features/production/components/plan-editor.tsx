import { zodResolver } from "@hookform/resolvers/zod";
import { useSetDailyPlanMutation } from "@mine360/api-client";
import { EQUIPMENT_CATEGORY_LABELS, formatQty, planTonnesPreview } from "@mine360/domain";
import { DailyPlanForm, type DailyPlan, type Equipment, type EquipmentCategory, type Geofence } from "@mine360/schemas";
import { Button, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, panelClass, SaveStateIndicator, Textarea, toast } from "@mine360/ui";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { useActionSubmit } from "../../shared/hooks/use-action-submit";

export interface PlanEditorProps {
  date: string;
  plan: DailyPlan | null;
  machines: Equipment[];
  areas: Geofence[];
  baseline: number | null;
  onDone: () => void;
}

/** Server field paths ("fuel_lines[1].equipment_id") → form paths ("fuel_lines.1.equipment_id"). */
const toFormPath = (path: string) => path.replace(/\[(\d+)\]/g, ".$1");

/**
 * ADD-44, ADD-51: the Site manager plans the day: fuel, oil and grease per machine, tonnes per work
 * area. The Preview shows the tonnes the litres should move at the site's baseline t/L (labelled,
 * never stored, ADD-52); the server totals the plan once saved. Needs the server (INV-23).
 */
export function PlanEditor({ date, plan, machines, areas, baseline, onDone }: PlanEditorProps) {
  const form = useForm<DailyPlanForm>({
    resolver: zodResolver(DailyPlanForm),
    defaultValues: {
      note: plan?.note ?? "",
      fuel_lines: plan?.fuel_lines.map((l) => ({ equipment_id: l.equipment.id, fuel_l: l.fuel_l, oil_l: l.oil_l, grease_kg: l.grease_kg })) ?? [],
      area_lines: plan?.area_lines.map((a) => ({ work_area_id: a.work_area.id, planned_t: a.planned_t })) ?? [],
    },
  });
  const { errors, isSubmitting } = form.formState;
  const fuel = useFieldArray({ control: form.control, name: "fuel_lines" });
  const area = useFieldArray({ control: form.control, name: "area_lines" });
  const fuelLines = useWatch({ control: form.control, name: "fuel_lines" });
  const preview = planTonnesPreview(fuelLines.map((l) => Number(l.fuel_l)), baseline);
  const mutation = useSetDailyPlanMutation();
  const action = useActionSubmit({ setError: form.setError, fields: [], mapField: toFormPath });
  const num = (name: `fuel_lines.${number}.${"fuel_l" | "oil_l" | "grease_kg"}` | `area_lines.${number}.planned_t`) => form.register(name, { valueAsNumber: true });

  const onSubmit = form.handleSubmit(async (v) => {
    const body = { note: v.note?.trim() || undefined, fuel_lines: v.fuel_lines, area_lines: v.area_lines };
    const saved = await action.run({ date, body }, (idempotencyKey) => mutation.mutateAsync({ date, body, idempotencyKey }));
    if (saved) {
      toast.success("Day plan saved");
      onDone();
    }
  });

  const unusedMachine = () => machines.find((m) => !fuelLines.some((l) => l.equipment_id === m.id))?.id ?? "";
  const areaLines = useWatch({ control: form.control, name: "area_lines" });
  const unusedArea = () => areas.find((a) => !areaLines.some((l) => l.work_area_id === a.id))?.id ?? "";

  return (
    <form noValidate onSubmit={onSubmit} aria-label="Plan the day" className={panelClass("card", "flex flex-col gap-5")}>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold">Fuel, oil and grease per machine</legend>
        {fuel.fields.map((field, i) => {
          const e = errors.fuel_lines?.[i];
          const id = `fl-${i}`;
          return (
            <div key={field.id} className="grid items-end gap-3 sm:grid-cols-[minmax(10rem,1fr)_8rem_7rem_7rem_auto]">
              <FormRow id={`${id}-machine`} label="Machine" error={e?.equipment_id?.message}>
                <NativeSelect className="w-full" {...fieldAria(`${id}-machine`, e?.equipment_id?.message, true)} {...form.register(`fuel_lines.${i}.equipment_id`)}>
                  {machines.map((m) => (
                    <NativeSelectOption key={m.id} value={m.id}>
                      {m.code} · {EQUIPMENT_CATEGORY_LABELS[m.category as EquipmentCategory] ?? m.category}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </FormRow>
              <FormRow id={`${id}-fuel`} label="Fuel (L)" error={e?.fuel_l?.message}>
                <Input type="number" step="any" min={0} {...fieldAria(`${id}-fuel`, e?.fuel_l?.message, true)} {...num(`fuel_lines.${i}.fuel_l`)} />
              </FormRow>
              <FormRow id={`${id}-oil`} label="Oil (L)" error={e?.oil_l?.message}>
                <Input type="number" step="any" min={0} {...fieldAria(`${id}-oil`, e?.oil_l?.message, true)} {...num(`fuel_lines.${i}.oil_l`)} />
              </FormRow>
              <FormRow id={`${id}-grease`} label="Grease (kg)" error={e?.grease_kg?.message}>
                <Input type="number" step="any" min={0} {...fieldAria(`${id}-grease`, e?.grease_kg?.message, true)} {...num(`fuel_lines.${i}.grease_kg`)} />
              </FormRow>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove machine line ${i + 1}`} onClick={() => fuel.remove(i)}>
                <Trash2Icon aria-hidden="true" />
              </Button>
            </div>
          );
        })}
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={fuel.fields.length >= machines.length}
          onClick={() => fuel.append({ equipment_id: unusedMachine(), fuel_l: 0, oil_l: 0, grease_kg: 0 })}
        >
          <PlusIcon aria-hidden="true" />
          Add a machine
        </Button>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold">Tonnes to the stockpile per work area</legend>
        <p aria-live="polite" className="text-sm">
          <span className="font-semibold">Preview:</span> {formatQty(preview.fuel_l, "L")} of fuel
          {preview.tonnes === null
            ? " — set a baseline t/L in Settings to see the tonnes it should move."
            : ` × ${baseline} t/L baseline ≈ ${formatQty(preview.tonnes, "t")}. An estimate, not saved.`}
        </p>
        {area.fields.map((field, i) => {
          const e = errors.area_lines?.[i];
          const id = `al-${i}`;
          return (
            <div key={field.id} className="grid items-end gap-3 sm:grid-cols-[minmax(10rem,1fr)_9rem_auto]">
              <FormRow id={`${id}-area`} label="Work area" error={e?.work_area_id?.message}>
                <NativeSelect className="w-full" {...fieldAria(`${id}-area`, e?.work_area_id?.message, true)} {...form.register(`area_lines.${i}.work_area_id`)}>
                  {areas.map((a) => (
                    <NativeSelectOption key={a.id} value={a.id}>
                      {a.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </FormRow>
              <FormRow id={`${id}-t`} label="Planned (t)" error={e?.planned_t?.message}>
                <Input type="number" step="any" min={0} {...fieldAria(`${id}-t`, e?.planned_t?.message, true)} {...num(`area_lines.${i}.planned_t`)} />
              </FormRow>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove work area line ${i + 1}`} onClick={() => area.remove(i)}>
                <Trash2Icon aria-hidden="true" />
              </Button>
            </div>
          );
        })}
        {errors.area_lines?.message || errors.area_lines?.root?.message ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {errors.area_lines.message ?? errors.area_lines.root?.message}
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={area.fields.length >= areas.length}
          onClick={() => area.append({ work_area_id: unusedArea(), planned_t: preview.tonnes ?? Number.NaN })}
        >
          <PlusIcon aria-hidden="true" />
          Add a work area
        </Button>
      </fieldset>

      <FormRow id="plan-note" label="Note (optional)" error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria("plan-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          Save day plan
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}
