import { CASH_CHARGE_LABELS, cashTotalPreview } from "@mine360/domain";
import { CASH_CHARGE_KINDS } from "@mine360/schemas";
import { Badge, Button, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, panelClass } from "@mine360/ui";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useFieldArray, useWatch, type UseFormReturn } from "react-hook-form";
import type { LinesForm } from "../lib/lines";


/**
 * ADD-62: a cash request's items and every known charge (transport, delivery, fees, other). The total
 * is their sum, shown as a Preview; the server checks the same sum and uses it for the approval rule.
 */
export function CashLinesFields({ form, currency, idPrefix }: { form: UseFormReturn<LinesForm>; currency: string; idPrefix: string }) {
  const lines = useFieldArray({ control: form.control, name: "lines" });
  const charges = useFieldArray({ control: form.control, name: "charges" });
  const watchedLines = useWatch({ control: form.control, name: "lines" });
  const watchedCharges = useWatch({ control: form.control, name: "charges" });
  const errors = form.formState.errors;
  const total = cashTotalPreview([...(watchedLines ?? []).map((l) => l?.amount), ...(watchedCharges ?? []).map((c) => c?.amount)]);

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold">Items</legend>
        {lines.fields.map((field, i) => {
          const e = errors.lines?.[i];
          return (
            <div key={field.id} className={panelClass("well", "grid items-end gap-2 sm:grid-cols-[1fr_6rem_6rem_9rem_auto]")}>
              <FormRow id={`${idPrefix}-line-${i}`} label={`Item ${i + 1}`} error={e?.description?.message}>
                <Input autoComplete="off" {...fieldAria(`${idPrefix}-line-${i}`, e?.description?.message, true)} {...form.register(`lines.${i}.description`)} />
              </FormRow>
              <FormRow id={`${idPrefix}-line-${i}-qty`} label="Quantity" error={e?.quantity?.message}>
                <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${idPrefix}-line-${i}-qty`, e?.quantity?.message)} {...form.register(`lines.${i}.quantity`)} />
              </FormRow>
              <FormRow id={`${idPrefix}-line-${i}-unit`} label="Unit" error={e?.unit?.message}>
                <Input autoComplete="off" placeholder="pcs" {...fieldAria(`${idPrefix}-line-${i}-unit`, e?.unit?.message)} {...form.register(`lines.${i}.unit`)} />
              </FormRow>
              <FormRow id={`${idPrefix}-line-${i}-amount`} label={`Amount (${currency})`} error={e?.amount?.message}>
                <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${idPrefix}-line-${i}-amount`, e?.amount?.message, true)} {...form.register(`lines.${i}.amount`)} />
              </FormRow>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove item ${i + 1}`} disabled={lines.fields.length === 1} onClick={() => lines.remove(i)}>
                <Trash2Icon aria-hidden="true" />
              </Button>
            </div>
          );
        })}
        {errors.lines?.root?.message || errors.lines?.message ? <p className="text-sm text-destructive">{errors.lines?.root?.message ?? errors.lines?.message}</p> : null}
        <p className="text-xs text-muted-foreground">Give goods a quantity so deliveries can be checked against it. Leave it empty for a service.</p>
        <Button type="button" variant="outline" className="self-start" onClick={() => lines.append({ description: "", amount: "", quantity: "", unit: "" })}>
          <PlusIcon aria-hidden="true" />
          Add an item
        </Button>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold">Known charges (transport, delivery, fees)</legend>
        {charges.fields.length === 0 ? <p className="text-sm text-muted-foreground">No charges. Add every known charge: the full total decides who approves.</p> : null}
        {charges.fields.map((field, i) => {
          const e = errors.charges?.[i];
          return (
            <div key={field.id} className={panelClass("well", "grid items-end gap-2 sm:grid-cols-[10rem_1fr_9rem_auto]")}>
              <FormRow id={`${idPrefix}-charge-${i}`} label={`Charge ${i + 1}`} error={e?.kind?.message}>
                <NativeSelect className="w-full" {...fieldAria(`${idPrefix}-charge-${i}`, e?.kind?.message, true)} {...form.register(`charges.${i}.kind`)}>
                  {CASH_CHARGE_KINDS.map((k) => (
                    <NativeSelectOption key={k} value={k}>
                      {CASH_CHARGE_LABELS[k]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </FormRow>
              <FormRow id={`${idPrefix}-charge-${i}-note`} label="Details (optional)" error={e?.description?.message}>
                <Input autoComplete="off" {...fieldAria(`${idPrefix}-charge-${i}-note`, e?.description?.message)} {...form.register(`charges.${i}.description`)} />
              </FormRow>
              <FormRow id={`${idPrefix}-charge-${i}-amount`} label={`Amount (${currency})`} error={e?.amount?.message}>
                <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${idPrefix}-charge-${i}-amount`, e?.amount?.message, true)} {...form.register(`charges.${i}.amount`)} />
              </FormRow>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove charge ${i + 1}`} onClick={() => charges.remove(i)}>
                <Trash2Icon aria-hidden="true" />
              </Button>
            </div>
          );
        })}
        <Button type="button" variant="outline" className="self-start" onClick={() => charges.append({ kind: "transport", description: "", amount: "" })}>
          <PlusIcon aria-hidden="true" />
          Add a charge
        </Button>
      </fieldset>

      <p className="flex flex-wrap items-center gap-2" aria-live="polite">
        <span className="text-sm text-muted-foreground">Total</span>
        <span className="tabular text-lg font-semibold" data-testid="cash-total">
          {total} {currency}
        </span>
        <Badge variant="outline">Preview</Badge>
      </p>
    </div>
  );
}
