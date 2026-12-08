import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useCreateInspectionMutation, useEquipmentList, useIdempotentSubmit, } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { harareLocalToIso, harareNowLocal, } from "@mine360/domain";
import { InspectionForm, PRESTART_ITEMS, type CreateInspectionRequest, } from "@mine360/schemas";
import {
  fieldAria,
  FormRow,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  Textarea,
  toast,
  YesNoField,
} from "@mine360/ui";

import { useState } from "react";
import { Controller, useForm, type FieldPath } from "react-hook-form";
import { useTodayShift } from "../../shared/hooks/use-today-shift";
import { InspectionsList } from "../components/inspections-list";

const ITEM_KEYS = PRESTART_ITEMS.map((i) => i.key);

function InspectionFormView({ sectionIds, sectionName }: { sectionIds: string[]; sectionName: (id: string) => string }) {
  const machines = useEquipmentList({ limit: 200 });
  const form = useForm<InspectionForm>({
    resolver: zodResolver(InspectionForm),
    defaultValues: { equipment_id: "", section_id: sectionIds[0] ?? "", items: {}, defects_note: "", item_keys: ITEM_KEYS },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateInspectionMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body: CreateInspectionRequest = {
      equipment_id: v.equipment_id,
      section_id: v.section_id,
      inspected_at: harareLocalToIso(harareNowLocal()),
      items: ITEM_KEYS.map((key) => ({ key, ok: v.items[key] === "yes" })),
      ...(v.defects_note ? { defects_note: v.defects_note } : {}),
    };
    try {
      const saved = await submit.run({ ...body, inspected_at: undefined }, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success(`${saved.equipment.code}: ${saved.result === "pass" ? "passed" : "defects recorded and reported"}`);
      submit.reset();
      form.reset({ equipment_id: "", section_id: v.section_id, items: {}, defects_note: "", item_keys: ITEM_KEYS });
    } catch (error) {
      const fields = ["equipment_id", "section_id", "defects_note", ...ITEM_KEYS.map((k) => `items.${k}`)] as FieldPath<InspectionForm>[];
      setMessage(applyServerErrors(error, form.setError, { fields }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className={panelClass("card", "flex flex-col gap-4")} aria-label="Pre-start inspection">
      {sectionIds.length > 1 ? (
        <FormRow id="inspection-section" label="Section" error={errors.section_id?.message}>
          <NativeSelect className="w-full" {...fieldAria("inspection-section", errors.section_id?.message)} {...form.register("section_id")}>
            {sectionIds.map((id) => (
              <NativeSelectOption key={id} value={id}>
                {sectionName(id)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
      ) : null}
      <FormRow id="inspection-machine" label="Machine" error={errors.equipment_id?.message}>
        <NativeSelect className="w-full" {...fieldAria("inspection-machine", errors.equipment_id?.message)} {...form.register("equipment_id")}>
          <NativeSelectOption value="">Choose…</NativeSelectOption>
          {(machines.data?.items ?? []).map((m) => (
            <NativeSelectOption key={m.id} value={m.id}>
              {m.code}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      {PRESTART_ITEMS.map((item) => (
        <Controller
          key={item.key}
          control={form.control}
          name={`items.${item.key}`}
          render={({ field }) => (
            <YesNoField
              id={`inspection-${item.key}`}
              legend={item.label}
              value={field.value}
              onChange={field.onChange}
              yesLabel="OK"
              noLabel="Defect"
              error={errors.items?.[item.key]?.message}
            />
          )}
        />
      ))}
      <FormRow id="inspection-defects" label="Defects found (required if any item is a defect)" error={errors.defects_note?.message}>
        <Textarea rows={2} {...fieldAria("inspection-defects", errors.defects_note?.message)} {...form.register("defects_note")} />
      </FormRow>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Save inspection"}
        </NeedsConnectionButton>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

/** Pre-start equipment checks: record each item as OK or defect; defects are reported to management. */
export function InspectionsPage() {
  const { mySectionIds, sectionName, isPending } = useTodayShift();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Inspections" description="Pre-start checks for each machine before it is released." />
      <RequirePermission perm="inspection.record">
        {isPending ? <Skeleton className="h-96 w-full" /> : <InspectionFormView sectionIds={mySectionIds} sectionName={sectionName} />}
      </RequirePermission>
      <section aria-labelledby="inspections-today-title" className="flex flex-col gap-3">
        <h2 id="inspections-today-title" className="text-lg font-medium">
          Today's inspections
        </h2>
        <InspectionsList />
      </section>
    </div>
  );
}
