import { zodResolver } from "@hookform/resolvers/zod";
import {
  applyServerErrors,
  problemMessage,
  useCosts,
  useCreateCostMutation,
  useCreateGoldSaleMutation,
  useEquipmentList,
  useGoldSales,
  useIdempotentSubmit,
} from "@mine360/api-client";
import { RequestCorrectionDialog, RequirePermission } from "@mine360/auth";
import { formatMoney, harareToday } from "@mine360/domain";
import { CostEntryForm, GoldSaleForm, type CostEntry, type CreateCostEntryRequest } from "@mine360/schemas";
import {
  Badge,
  Button,
  DataTable,
  dataTableColumns,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  panelClass,
  toast,
} from "@mine360/ui";
import { FilePenIcon } from "lucide-react";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { addDays } from "../../shared/lib/dates";

const CATEGORY_LABELS = { hire: "Equipment hire", running: "Day-to-day running", fuel: "Fuel", wages: "Wages", other: "Other" } as const;
const costCol = dataTableColumns<CostEntry>();

function CostForm() {
  const machines = useEquipmentList({ limit: 200 });
  const form = useForm<CostEntryForm>({
    resolver: zodResolver(CostEntryForm),
    defaultValues: {
      date: harareToday(), category: "running", description: "", amount: "", currency: "USD", equipment_id: "", supplier: "", rate_basis: "", quantity: "", invoice_ref: "",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const category = useWatch({ control: form.control, name: "category" });
  const mutation = useCreateCostMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    const body: CreateCostEntryRequest = {
      date: v.date, category: v.category, description: v.description, amount: { amount: v.amount, currency: v.currency },
      ...(v.equipment_id ? { equipment_id: v.equipment_id } : {}),
      ...(v.supplier ? { supplier: v.supplier } : {}),
      ...(v.rate_basis ? { rate_basis: v.rate_basis } : {}),
      ...(v.quantity ? { quantity: Number(v.quantity) } : {}),
      ...(v.invoice_ref ? { invoice_ref: v.invoice_ref } : {}),
    };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success("Cost recorded");
      form.reset({ ...v, description: "", amount: "", quantity: "", invoice_ref: "" });
      submit.reset();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["date", "category", "description", "equipment_id", "supplier", "quantity", "invoice_ref"] });
    }
  });
  const err = (name: keyof CostEntryForm) => errors[name]?.message;
  return (
    <form onSubmit={onSubmit} noValidate aria-label="Record a cost" className={panelClass("well", "grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4")}>
      <FormRow id="cost-date" label="Date" error={err("date")}>
        <Input type="date" {...fieldAria("cost-date", err("date"))} {...form.register("date")} />
      </FormRow>
      <FormRow id="cost-category" label="Kind of cost" error={err("category")}>
        <NativeSelect className="w-full" {...fieldAria("cost-category", err("category"))} {...form.register("category")}>
          {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
            <NativeSelectOption key={k} value={k}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      <FormRow id="cost-amount" label="Amount" error={err("amount")}>
        <Input inputMode="decimal" {...fieldAria("cost-amount", err("amount"))} {...form.register("amount")} />
      </FormRow>
      <FormRow id="cost-currency" label="Currency" error={err("currency")}>
        <NativeSelect className="w-full" {...fieldAria("cost-currency", err("currency"))} {...form.register("currency")}>
          <NativeSelectOption value="USD">USD</NativeSelectOption>
          <NativeSelectOption value="ZWG">ZWG</NativeSelectOption>
        </NativeSelect>
      </FormRow>
      <div className="sm:col-span-2">
        <FormRow id="cost-description" label="What it was" error={err("description")}>
          <Input {...fieldAria("cost-description", err("description"))} {...form.register("description")} />
        </FormRow>
      </div>
      <FormRow id="cost-supplier" label="Supplier — optional" error={err("supplier")}>
        <Input {...fieldAria("cost-supplier", err("supplier"))} {...form.register("supplier")} />
      </FormRow>
      <FormRow id="cost-invoice" label="Invoice number — optional" error={err("invoice_ref")}>
        <Input {...fieldAria("cost-invoice", err("invoice_ref"))} {...form.register("invoice_ref")} />
      </FormRow>
      {category === "hire" ? (
        <>
          <FormRow id="cost-machine" label="Machine hired" error={err("equipment_id")}>
            <NativeSelect className="w-full" {...fieldAria("cost-machine", err("equipment_id"))} {...form.register("equipment_id")}>
              <NativeSelectOption value="">Not in the register</NativeSelectOption>
              {(machines.data?.items ?? []).map((m) => (
                <NativeSelectOption key={m.id} value={m.id}>
                  {m.code}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormRow>
          <FormRow id="cost-basis" label="Rate per" error={err("rate_basis")}>
            <NativeSelect className="w-full" {...fieldAria("cost-basis", err("rate_basis"))} {...form.register("rate_basis")}>
              <NativeSelectOption value="">Not given</NativeSelectOption>
              <NativeSelectOption value="day">Day</NativeSelectOption>
              <NativeSelectOption value="hour">Hour</NativeSelectOption>
            </NativeSelect>
          </FormRow>
          <FormRow id="cost-quantity" label="Days or hours" error={err("quantity")}>
            <Input inputMode="decimal" {...fieldAria("cost-quantity", err("quantity"))} {...form.register("quantity")} />
          </FormRow>
        </>
      ) : null}
      <div className="flex items-end sm:col-span-2 lg:col-span-4">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Record cost"}
        </NeedsConnectionButton>
      </div>
    </form>
  );
}

/** ADD-29: daily project costs, append-only; a wrong entry is corrected, never edited (INV-21). */
export function CostsPanel() {
  const today = harareToday();
  const costs = useCosts({ from: addDays(today, -13), to: addDays(today, 1) });
  const [correcting, setCorrecting] = useState<CostEntry | null>(null);
  const columns = [
    costCol.accessor("date", { header: "Date" }),
    costCol.accessor((c) => CATEGORY_LABELS[c.category], { id: "category", header: "Kind" }),
    costCol.accessor("description", {
      header: "What",
      cell: (c) => (
        <span className="flex flex-col">
          <span>{c.getValue()}</span>
          <span className="text-xs text-muted-foreground">
            {[c.row.original.equipment_code, c.row.original.supplier, c.row.original.invoice_ref && `Invoice ${c.row.original.invoice_ref}`].filter(Boolean).join(" · ")}
          </span>
        </span>
      ),
    }),
    costCol.accessor((c) => Number(c.amount.amount), {
      id: "amount",
      header: "Amount",
      cell: (c) => (
        <span className="flex items-center justify-end gap-2">
          {c.row.original.corrected ? <Badge variant="outline">Corrected</Badge> : null}
          <span className="tabular">{formatMoney(c.row.original.amount)}</span>
        </span>
      ),
    }),
    costCol.accessor("recorded_by_name", { header: "Recorded by" }),
    costCol.display({
      id: "correct",
      header: "",
      cell: (c) => (
        <RequirePermission perm="correction.request">
          <Button type="button" variant="ghost" size="sm" aria-label={`Correct ${c.row.original.description}`} onClick={() => setCorrecting(c.row.original)}>
            <FilePenIcon aria-hidden="true" />
            Correct
          </Button>
        </RequirePermission>
      ),
    }),
  ];
  return (
    <div className="flex flex-col gap-3">
      <RequirePermission perm="cost.record">
        <CostForm />
      </RequirePermission>
      <DataTable
        caption="Costs in the last two weeks"
        columns={columns}
        data={costs.data ?? []}
        numericColumns={["amount"]}
        getRowId={(c) => c.id}
        isLoading={costs.isPending}
        error={costs.error ? problemMessage(costs.error).detail : null}
        onRetry={() => void costs.refetch()}
        searchLabel="Search costs"
        emptyTitle="No costs recorded in the last two weeks"
      />
      {correcting ? (
        <RequestCorrectionDialog
          targetType="cost_entry"
          targetId={correcting.id}
          title={`Cost · ${correcting.description}`}
          fields={[
            { field: "amount", label: `Amount (${correcting.amount.currency})`, kind: "number", current: Number(correcting.amount.amount) },
            { field: "description", label: "What it was", kind: "text", current: correcting.description },
          ]}
          onClose={() => setCorrecting(null)}
        />
      ) : null}
    </div>
  );
}

/** ADD-30: gold sold, the site's income (entered by management, INV-16). */
export function GoldSalesPanel() {
  const today = harareToday();
  const sales = useGoldSales({ from: addDays(today, -29), to: addDays(today, 1) });
  const form = useForm<GoldSaleForm>({
    resolver: zodResolver(GoldSaleForm),
    defaultValues: { date: today, grams: "", price_per_g: "", currency: "USD", buyer: "", reference: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateGoldSaleMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      date: v.date, grams: Number(v.grams), price_per_g: { amount: v.price_per_g, currency: v.currency },
      ...(v.buyer ? { buyer: v.buyer } : {}), ...(v.reference ? { reference: v.reference } : {}),
    };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success("Gold sale recorded");
      form.reset({ ...v, grams: "", price_per_g: v.price_per_g, reference: "" });
      submit.reset();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["date", "grams", "buyer", "reference"] });
    }
  });
  const err = (name: keyof GoldSaleForm) => errors[name]?.message;
  return (
    <div className="flex flex-col gap-3">
      <RequirePermission perm="income.record">
        <form onSubmit={onSubmit} noValidate aria-label="Record gold sold" className={panelClass("well", "grid gap-3 p-4 sm:grid-cols-3 lg:grid-cols-6")}>
          <FormRow id="gold-date" label="Date" error={err("date")}>
            <Input type="date" {...fieldAria("gold-date", err("date"))} {...form.register("date")} />
          </FormRow>
          <FormRow id="gold-grams" label="Gold sold (g)" error={err("grams")}>
            <Input inputMode="decimal" {...fieldAria("gold-grams", err("grams"))} {...form.register("grams")} />
          </FormRow>
          <FormRow id="gold-price" label="Price per gram" error={err("price_per_g")}>
            <Input inputMode="decimal" {...fieldAria("gold-price", err("price_per_g"))} {...form.register("price_per_g")} />
          </FormRow>
          <FormRow id="gold-currency" label="Currency" error={err("currency")}>
            <NativeSelect className="w-full" {...fieldAria("gold-currency", err("currency"))} {...form.register("currency")}>
              <NativeSelectOption value="USD">USD</NativeSelectOption>
              <NativeSelectOption value="ZWG">ZWG</NativeSelectOption>
            </NativeSelect>
          </FormRow>
          <FormRow id="gold-buyer" label="Buyer — optional" error={err("buyer")}>
            <Input {...fieldAria("gold-buyer", err("buyer"))} {...form.register("buyer")} />
          </FormRow>
          <FormRow id="gold-ref" label="Reference — optional" error={err("reference")}>
            <Input {...fieldAria("gold-ref", err("reference"))} {...form.register("reference")} />
          </FormRow>
          <div className="sm:col-span-3 lg:col-span-6">
            <NeedsConnectionButton type="submit" disabled={isSubmitting}>
              {submit.state === "failed" ? "Not saved — Retry" : "Record gold sold"}
            </NeedsConnectionButton>
          </div>
        </form>
      </RequirePermission>
      <ul aria-label="Gold sold in the last 30 days" className="flex flex-col divide-y">
        {(sales.data ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span>
              <span className="font-semibold">{s.date}</span> · {s.grams} g × {formatMoney(s.price_per_g)}
              {s.buyer ? ` · ${s.buyer}` : ""}
              {s.reference ? ` · ${s.reference}` : ""}
            </span>
            <span className="tabular font-semibold">{formatMoney(s.value)}</span>
          </li>
        ))}
        {sales.data?.length === 0 ? <li className="py-2 text-sm text-muted-foreground">No gold sold in the last 30 days.</li> : null}
      </ul>
    </div>
  );
}
