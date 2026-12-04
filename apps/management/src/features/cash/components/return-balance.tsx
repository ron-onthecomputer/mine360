import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useCashRequestActionMutation, useIdempotentSubmit } from "@mine360/api-client";
import { ReturnBalanceForm, type CashRequest } from "@mine360/schemas";
import { Button, fieldAria, FormRow, Input, NeedsConnectionButton, panelClass, SaveStateIndicator, toast } from "@mine360/ui";
import { useState } from "react";
import { useForm } from "react-hook-form";

/** Records change handed back to the cashier, its own state beside the receipts (INV-17). */
export function ReturnBalance({ request }: { request: CashRequest }) {
  const [open, setOpen] = useState(false);
  const form = useForm<ReturnBalanceForm>({ resolver: zodResolver(ReturnBalanceForm), defaultValues: { amount: "", note: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCashRequestActionMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  if (!open) return <NeedsConnectionButton onClick={() => setOpen(true)}>Record returned change</NeedsConnectionButton>;

  const id = (name: string) => `return-${name}-${request.id}`;
  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { amount: { amount: v.amount, currency: request.amount.currency }, note: v.note || undefined };
    try {
      await submit.run({ id: request.id, body }, (idempotencyKey) =>
        mutation.mutateAsync({ cashRequestId: request.id, action: "return-balance", body, idempotencyKey }),
      );
      toast.success("Returned change recorded");
      form.reset();
      setOpen(false);
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["amount", "note"] }).message);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate aria-label="Record returned change" className={panelClass("well", "flex w-full flex-col gap-3")}>
      <FormRow id={id("amount")} label={`Change returned (${request.amount.currency})`} error={errors.amount?.message}>
        <Input inputMode="decimal" {...fieldAria(id("amount"), errors.amount?.message)} {...form.register("amount")} />
      </FormRow>
      <FormRow id={id("note")} label="Note (optional)" error={errors.note?.message}>
        <Input {...fieldAria(id("note"), errors.note?.message)} {...form.register("note")} />
      </FormRow>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Record returned change"}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}
