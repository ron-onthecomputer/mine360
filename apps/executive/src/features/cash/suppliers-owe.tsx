import { zodResolver } from "@hookform/resolvers/zod";
import { problemMessage, useActionSubmit, useSupplierObligations, useWaiveObligationMutation } from "@mine360/api-client";
import { usePermission, useMe } from "@mine360/auth";
import { formatHarare, formatMoney } from "@mine360/domain";
import { WaiveObligationForm, type SupplierObligation } from "@mine360/schemas";
import { ActionDialog, ErrorState, fieldAria, FormRow, NeedsConnectionButton, SectionCard, Skeleton, Textarea, toast } from "@mine360/ui";
import { HandCoinsIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";

const KIND = { replacement: "Replacement goods", refund: "Refund", credit: "Credit note" } as const;

function Waive({ obligation }: { obligation: SupplierObligation }) {
  const [open, setOpen] = useState(false);
  const form = useForm<WaiveObligationForm>({ resolver: zodResolver(WaiveObligationForm), defaultValues: { reason: "" } });
  const mutation = useWaiveObligationMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["reason"] });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { reason: v.reason.trim() };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ obligationId: obligation.id, body, idempotencyKey }))) {
      toast.success("Waived: nothing more is owed on it");
      setOpen(false);
    }
  });
  const id = `waive-${obligation.id}`;
  return (
    <>
      <NeedsConnectionButton size="sm" variant="outline" onClick={() => setOpen(true)}>
        Waive it
      </NeedsConnectionButton>
      <ActionDialog
        open={open}
        onOpenChange={setOpen}
        title={`Waive: ${KIND[obligation.kind]} from ${obligation.supplier ?? "the supplier"}`}
        description="Nothing more will be owed. The reason is kept in the request's history."
        submitLabel="Waive"
        destructive
        onSubmit={onSubmit}
        isSubmitting={isSubmitting}
        state={action.state}
        failure={action.failure}
      >
        <FormRow id={id} label="Why is nothing more owed?" error={errors.reason?.message}>
          <Textarea rows={3} {...fieldAria(id, errors.reason?.message, true)} {...form.register("reason")} />
        </FormRow>
      </ActionDialog>
    </>
  );
}

/**
 * additions.md §L (CQ-82): replacements, refunds and credits suppliers still owe. They stay open until
 * settled (the Site manager or the cashier) or waived by an executive who did not raise them.
 */
export function SuppliersOwe() {
  const me = useMe();
  const canWaive = usePermission("cash.approve");
  const list = useSupplierObligations({ status: "open", limit: 200 });
  const items = list.data?.items ?? [];
  const total = items.filter((o) => o.amount?.currency === "USD").reduce((s, o) => s + Number(o.amount?.amount ?? 0), 0);
  return (
    <SectionCard title={`What suppliers still owe (${items.length})`} icon={HandCoinsIcon} description={items.length ? `USD ${total.toFixed(2)} in refunds and credits, plus any replacement goods.` : "Nothing is owed by a supplier."}>
      {list.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : list.isError ? (
        <ErrorState message={problemMessage(list.error).detail} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? null : (
        <ul aria-label="Open supplier obligations" className="flex flex-col divide-y text-sm">
          {items.map((o) => (
            <li key={o.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <span>
                <span className="font-semibold">
                  {KIND[o.kind]}
                  {o.amount ? ` ${formatMoney(o.amount)}` : ""}
                  {o.item ? ` of ${o.quantity ?? ""} × ${o.item}` : ""}
                </span>{" "}
                from {o.supplier ?? "the supplier"} on “{o.purpose}”: {o.reason} — raised by {o.raised_by_name}, {formatHarare(o.raised_at)}
              </span>
              {canWaive && me?.name !== o.raised_by_name ? <Waive obligation={o} /> : null}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
