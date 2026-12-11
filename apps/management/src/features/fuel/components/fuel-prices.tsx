import { zodResolver } from "@hookform/resolvers/zod";
import { problemMessage, useActionSubmit, useFuelStockValue, useRecordFuelPriceMutation, useVerifyFuelPriceMutation } from "@mine360/api-client";
import { usePermission, useMe } from "@mine360/auth";
import { formatHarare, formatMoney, formatQty, harareToday } from "@mine360/domain";
import { FuelPriceForm, type FuelMovement, type FuelPrice } from "@mine360/schemas";
import { Badge, Button, ErrorState, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, panelClass, SaveStateIndicator, Skeleton, toast } from "@mine360/ui";
import { BadgeCheckIcon, CircleDashedIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";

/* additions.md §L (CQ-84): each delivery's price from its supplier document (the Fuel Controller
   records it, the cashier verifies it), and what is in each tank at those prices, oldest delivery
   first. Litres with no recorded price are "not recorded", never 0. */

function PriceForm({ delivery, onDone }: { delivery: FuelMovement; onDone: () => void }) {
  const form = useForm<FuelPriceForm>({ resolver: zodResolver(FuelPriceForm), defaultValues: { kind: "invoice", supplier: "", reference: "", document_date: harareToday(), usd_per_l: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useRecordFuelPriceMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["kind", "supplier", "reference", "document_date", "usd_per_l"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { ...v, supplier: v.supplier.trim(), reference: v.reference.trim() };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ movementId: delivery.id, body, idempotencyKey }))) {
      toast.success("Price recorded: the cashier verifies it against the document.");
      onDone();
    }
  });
  const id = `fp-${delivery.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={`Price of the delivery on ${formatHarare(delivery.occurred_at)}`} className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormRow id={`${id}-kind`} label="From" error={errors.kind?.message}>
          <NativeSelect className="w-full" {...fieldAria(`${id}-kind`, errors.kind?.message, true)} {...form.register("kind")}>
            <NativeSelectOption value="invoice">Invoice</NativeSelectOption>
            <NativeSelectOption value="quotation">Quotation</NativeSelectOption>
          </NativeSelect>
        </FormRow>
        <FormRow id={`${id}-supplier`} label="Supplier" error={errors.supplier?.message}>
          <Input autoComplete="off" {...fieldAria(`${id}-supplier`, errors.supplier?.message, true)} {...form.register("supplier")} />
        </FormRow>
        <FormRow id={`${id}-ref`} label="Document number" error={errors.reference?.message}>
          <Input autoComplete="off" {...fieldAria(`${id}-ref`, errors.reference?.message, true)} {...form.register("reference")} />
        </FormRow>
        <FormRow id={`${id}-date`} label="Document date" error={errors.document_date?.message}>
          <Input type="date" {...fieldAria(`${id}-date`, errors.document_date?.message, true)} {...form.register("document_date")} />
        </FormRow>
        <FormRow id={`${id}-price`} label="Price (USD per litre)" error={errors.usd_per_l?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${id}-price`, errors.usd_per_l?.message, true)} {...form.register("usd_per_l")} />
        </FormRow>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Record the price
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

function PriceLine({ price }: { price: FuelPrice }) {
  const me = useMe();
  const canVerify = usePermission("receipt.verify");
  const mutation = useVerifyFuelPriceMutation();
  const action = useActionSubmit({ setError: () => undefined, fields: [] });
  const verify = () => void action.run({ verify: price.id }, (idempotencyKey) => mutation.mutateAsync({ priceId: price.id, idempotencyKey })).then((r) => r && toast.success("Price verified"));
  return (
    <li className="flex flex-wrap items-center gap-2" data-price={price.id}>
      <span>
        {price.kind === "invoice" ? "Invoice" : "Quotation"} {price.reference} ({price.supplier}, {price.document_date}): <span className="font-semibold">USD {price.usd_per_l}/L</span> — recorded by {price.recorded_by_name}
      </span>
      {price.verified_at ? (
        <Badge variant="success">
          <BadgeCheckIcon aria-hidden="true" />
          Verified by {price.verified_by_name}
        </Badge>
      ) : (
        <Badge variant="warning">
          <CircleDashedIcon aria-hidden="true" />
          Not verified
        </Badge>
      )}
      {!price.verified_at && canVerify && me?.name !== price.recorded_by_name ? (
        <>
          <NeedsConnectionButton size="sm" variant="outline" onClick={verify}>
            Checked against the document
          </NeedsConnectionButton>
          <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={verify} />
        </>
      ) : null}
    </li>
  );
}

/** Deliveries with their prices; the Fuel Controller adds a price, the cashier verifies it. */
export function DeliveryPrices({ deliveries }: { deliveries: readonly FuelMovement[] }) {
  const canRecord = usePermission("fuel.issue");
  const [adding, setAdding] = useState<string | null>(null);
  if (deliveries.length === 0) return null;
  return (
    <ul aria-label="Delivery prices" className="flex flex-col gap-3 text-sm">
      {deliveries.map((d) => {
        const prices = d.prices ?? [];
        const invoices = prices.filter((p) => p.kind === "invoice");
        const quote = prices.find((p) => p.kind === "quotation");
        const invoice = invoices.at(-1);
        const differs = quote && invoice && quote.usd_per_l !== invoice.usd_per_l;
        return (
          <li key={d.id} className={panelClass("well", "flex flex-col gap-2 p-3")} data-delivery={d.id}>
            <p className="font-semibold">
              {formatQty(d.litres, "L")} delivered {formatHarare(d.occurred_at)}
              {d.evidence ? ` · ${d.evidence}` : ""}
            </p>
            {prices.length === 0 ? <p className="font-semibold">Price not recorded</p> : <ul className="flex flex-col gap-1">{prices.map((p) => <PriceLine key={p.id} price={p} />)}</ul>}
            {differs ? (
              <p className="font-semibold">
                The invoice (USD {invoice.usd_per_l}/L) differs from the quotation (USD {quote.usd_per_l}/L): the invoice is used.
              </p>
            ) : null}
            {adding === d.id ? (
              <PriceForm delivery={d} onDone={() => setAdding(null)} />
            ) : canRecord ? (
              <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setAdding(d.id)}>
                {prices.length === 0 ? "Record the price" : "Add the invoice or another document"}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** What is in each tank at its delivery prices, oldest delivery first (the order fuel leaves). */
export function StockValue() {
  const value = useFuelStockValue();
  if (value.isPending) return <Skeleton className="h-32 w-full" aria-label="Loading the stock value" />;
  if (value.error) return <ErrorState message={problemMessage(value.error).detail} onRetry={() => void value.refetch()} />;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {value.data.map((t) => (
        <div key={t.tank_id} className={panelClass("card", "flex flex-col gap-2 text-sm")} data-tank={t.tank_id}>
          <p className="text-base font-semibold">{t.name}</p>
          <p>
            <span className="font-semibold">{formatMoney(t.value)}</span> for {formatQty(t.priced_l, "L")} with a price
            {t.unpriced_l > 0 ? <span className="font-semibold"> · {formatQty(t.unpriced_l, "L")} with no recorded price</span> : null}
          </p>
          <ol aria-label={`${t.name}: what leaves first`} className="flex flex-col gap-0.5">
            {t.layers.map((l, i) => (
              <li key={`${l.movement_id ?? "none"}-${i}`}>
                {i + 1}. {formatQty(l.litres, "L")}{" "}
                {l.usd_per_l ? `at USD ${l.usd_per_l}/L (${l.price_kind} ${l.reference ?? ""}${l.verified ? ", verified" : ", not verified"}) = ${l.value ? formatMoney(l.value) : "—"}` : "— price not recorded"}
                {l.delivered_at ? ` · delivered ${formatHarare(l.delivered_at, "date")}` : ""}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}
