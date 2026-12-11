import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useIdempotentSubmit, useReceiveDeliveryMutation, useRecordDeliveryMutation } from "@mine360/api-client";
import { RequirePermission, useMe } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import { ReceiveDeliveryForm, RecordDeliveryForm, type CashDelivery, type CashRequest, type DeliveryStatus } from "@mine360/schemas";
import { Badge, Button, fieldAria, FormRow, Input, NeedsConnectionButton, panelClass, SaveStateIndicator, Textarea, toast } from "@mine360/ui";
import { CircleCheckIcon, CircleDashedIcon, PackageCheckIcon, PackageIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";

const STATUS: Record<DeliveryStatus, { label: string; icon: LucideIcon; variant: "outline" | "warning" | "info" | "success" }> = {
  not_applicable: { label: "No goods to deliver", icon: CircleDashedIcon, variant: "outline" },
  awaiting_delivery: { label: "Awaiting delivery", icon: PackageIcon, variant: "warning" },
  awaiting_receipt: { label: "Delivered — awaiting receipt", icon: PackageIcon, variant: "info" },
  partly_received: { label: "Partly received", icon: TriangleAlertIcon, variant: "warning" },
  received: { label: "Received in full", icon: PackageCheckIcon, variant: "success" },
  // additions.md §L: the rest closed by an executive's approval; what was paid for it may be owed back.
  closed_short: { label: "Closed: the rest will not arrive", icon: PackageCheckIcon, variant: "info" },
};

const qty = (n: number) => String(Number(n.toFixed(3)));

function itemName(request: CashRequest, index: number) {
  const line = request.lines?.[index];
  return line ? `${line.description}${line.unit ? ` (${line.unit})` : ""}` : `Item ${index + 1}`;
}

/** Ordered, delivered and accepted per item with a quantity. */
function totals(request: CashRequest) {
  return (request.lines ?? []).flatMap((line, index) => {
    if (!line.quantity) return [];
    const deliveries = request.deliveries ?? [];
    const delivered = deliveries.flatMap((d) => d.lines).filter((l) => l.line_index === index).reduce((s, l) => s + l.quantity, 0);
    const accepted = deliveries.flatMap((d) => d.received?.lines ?? []).filter((l) => l.line_index === index).reduce((s, l) => s + l.accepted, 0);
    return [{ index, ordered: line.quantity, delivered, accepted }];
  });
}

function RecordForm({ request, onDone }: { request: CashRequest; onDone: () => void }) {
  const open = totals(request).filter((t) => t.delivered < t.ordered);
  const form = useForm<RecordDeliveryForm>({ resolver: zodResolver(RecordDeliveryForm), defaultValues: { lines: open.map((t) => ({ line_index: t.index, quantity: "" })), note: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useRecordDeliveryMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      lines: v.lines.filter((l) => l.quantity && Number(l.quantity) > 0).map((l) => ({ line_index: l.line_index, quantity: Number(l.quantity) })),
      ...(v.note?.trim() ? { note: v.note.trim() } : {}),
    };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ cashRequestId: request.id, body, idempotencyKey }));
      toast.success("Delivery recorded: a Site manager confirms what was received.");
      onDone();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["note"] });
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate aria-label={`Record a delivery for ${request.purpose}`} className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <p className="text-sm">What arrived on site now. A partial delivery is fine; the rest stays open.</p>
      {open.map((t, i) => {
        const id = `dl-${request.id}-${t.index}`;
        const e = errors.lines?.[i]?.quantity?.message;
        return (
          <FormRow key={t.index} id={id} label={`${itemName(request, t.index)}: delivered now (${qty(t.ordered - t.delivered)} still to come)`} error={e}>
            <Input inputMode="decimal" autoComplete="off" {...fieldAria(id, e)} {...form.register(`lines.${i}.quantity`)} />
          </FormRow>
        );
      })}
      {errors.lines?.root?.message || errors.lines?.message ? <p className="text-sm text-destructive">{errors.lines?.root?.message ?? errors.lines?.message}</p> : null}
      <FormRow id={`dl-${request.id}-note`} label="Note (optional): delivery note number, who brought it" error={errors.note?.message}>
        <Input autoComplete="off" {...fieldAria(`dl-${request.id}-note`, errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Record delivered on site"}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

function ReceiveForm({ request, delivery, onDone }: { request: CashRequest; delivery: CashDelivery; onDone: () => void }) {
  const form = useForm<ReceiveDeliveryForm>({
    resolver: zodResolver(ReceiveDeliveryForm),
    defaultValues: { lines: delivery.lines.map((l) => ({ line_index: l.line_index, delivered: l.quantity, accepted: qty(l.quantity), damaged: "0" })), note: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useReceiveDeliveryMutation();
  const submit = useIdempotentSubmit();
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      lines: v.lines.map((l) => ({ line_index: l.line_index, accepted: Number(l.accepted), damaged: Number(l.damaged) })),
      ...(v.note?.trim() ? { note: v.note.trim() } : {}),
    };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ cashRequestId: request.id, deliveryId: delivery.id, body, idempotencyKey }));
      toast.success("Receipt confirmed.");
      onDone();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["note"] });
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate aria-label={`Confirm what was received from ${delivery.delivered_by_name}'s delivery`} className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <p className="text-sm">Count what is here. Anything not accepted or damaged is recorded as short.</p>
      {delivery.lines.map((l, i) => {
        const id = `rc-${delivery.id}-${l.line_index}`;
        const e = errors.lines?.[i];
        return (
          <fieldset key={l.line_index} className="grid gap-2 sm:grid-cols-[1fr_8rem_8rem]">
            <legend className="mb-1 text-sm font-semibold">
              {itemName(request, l.line_index)}: {qty(l.quantity)} delivered
            </legend>
            <span className="hidden sm:block" />
            <FormRow id={`${id}-ok`} label="Accepted" error={e?.accepted?.message}>
              <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${id}-ok`, e?.accepted?.message, true)} {...form.register(`lines.${i}.accepted`)} />
            </FormRow>
            <FormRow id={`${id}-bad`} label="Damaged" error={e?.damaged?.message}>
              <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${id}-bad`, e?.damaged?.message, true)} {...form.register(`lines.${i}.damaged`)} />
            </FormRow>
          </fieldset>
        );
      })}
      <FormRow id={`rc-${delivery.id}-note`} label="Note (needed when anything is damaged or short)" error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria(`rc-${delivery.id}-note`, errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Confirm received"}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

/**
 * ADD-65: where the goods are. "Delivered on site" and "Received" are separate steps by different
 * people (the Site manager confirms receipt). Partial deliveries stay open; payment or approval never
 * marks goods received.
 */
export function DeliveriesPanel({ request }: { request: CashRequest }) {
  const me = useMe();
  const [recording, setRecording] = useState(false);
  const [receiving, setReceiving] = useState<string | null>(null);
  const status = request.delivery_status ?? "not_applicable";
  if (status === "not_applicable") return null;
  const { label, icon: Icon, variant } = STATUS[status];
  const canDeliver = ["approved", "released", "partially_accounted", "accounted", "closed"].includes(request.state) && totals(request).some((t) => t.delivered < t.ordered);

  return (
    <section aria-label="Deliveries" className={panelClass("well", "flex flex-col gap-3 p-3 text-sm")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">Goods</span>
        <Badge variant={variant} data-status={status}>
          <Icon aria-hidden="true" />
          <span>{label}</span>
        </Badge>
      </div>
      <ul aria-label="Ordered and received" className="flex flex-col gap-0.5">
        {totals(request).map((t) => (
          <li key={t.index}>
            {itemName(request, t.index)}: {qty(t.ordered)} ordered · {qty(t.delivered)} delivered · {qty(t.accepted)} accepted
          </li>
        ))}
      </ul>
      {(request.deliveries ?? []).length > 0 ? (
        <ol aria-label="Delivery records" className="flex flex-col gap-2">
          {(request.deliveries ?? []).map((d) => (
            <li key={d.id} className="flex flex-col gap-1 border-l-2 pl-3">
              <span>
                Delivered on site: {d.lines.map((l) => `${qty(l.quantity)} × ${itemName(request, l.line_index)}`).join(", ")} — recorded by {d.delivered_by_name},{" "}
                {formatHarare(d.delivered_at)}
                {d.note ? ` — "${d.note}"` : ""}
              </span>
              {d.received ? (
                <span className="flex items-start gap-1">
                  <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  Received by {d.received.received_by_name}, {formatHarare(d.received.received_at)}:{" "}
                  {d.received.lines.map((l) => `${itemName(request, l.line_index)} ${qty(l.accepted)} accepted, ${qty(l.damaged)} damaged, ${qty(l.short)} short`).join("; ")}
                  {d.received.note ? ` — "${d.received.note}"` : ""}
                </span>
              ) : receiving === d.id ? (
                <ReceiveForm request={request} delivery={d} onDone={() => setReceiving(null)} />
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  <CircleDashedIcon aria-hidden="true" className="size-4 shrink-0" />
                  Not checked yet.
                  <RequirePermission perm="delivery.receive">
                    {me?.name === d.delivered_by_name ? (
                      <span className="text-muted-foreground">You recorded it: a different person confirms receipt.</span>
                    ) : (
                      <NeedsConnectionButton size="sm" onClick={() => setReceiving(d.id)}>
                        Confirm received
                      </NeedsConnectionButton>
                    )}
                  </RequirePermission>
                </span>
              )}
            </li>
          ))}
        </ol>
      ) : null}
      {recording ? (
        <RecordForm request={request} onDone={() => setRecording(false)} />
      ) : canDeliver ? (
        <RequirePermission perm="delivery.record">
          <NeedsConnectionButton variant="outline" className="self-start" onClick={() => setRecording(true)}>
            Record delivered on site
          </NeedsConnectionButton>
        </RequirePermission>
      ) : null}
    </section>
  );
}
