import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useIdempotentSubmit, useReceiptActionMutation } from "@mine360/api-client";
import { RequirePermission, useMe } from "@mine360/auth";
import { formatMoney } from "@mine360/domain";
import { compareMoney, ReceiptReviewForm, type CashRequest, type Receipt } from "@mine360/schemas";
import { Badge, Checkbox, StoredFileLink, fieldAria, FormRow, Label, NeedsConnectionButton, panelClass, SaveStateIndicator, Textarea, toast } from "@mine360/ui";
import { CircleCheckIcon, CircleXIcon, HourglassIcon } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

/**
 * Checking one receipt (ADD-06): open the file, compare it with what was requested and released,
 * then confirm the match or reject it. Nobody checks a receipt they handed in (INV-17).
 */
function ReviewForm({ receipt, request, opened }: { receipt: Receipt; request: CashRequest; opened: boolean }) {
  const form = useForm<ReceiptReviewForm>({ resolver: zodResolver(ReceiptReviewForm), defaultValues: { compared: false, note: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useReceiptActionMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const id = (name: string) => `receipt-${name}-${receipt.id}`;

  const send = async (action: "verify" | "reject", values: ReceiptReviewForm) => {
    setMessage(null);
    const body = { note: values.note || undefined, ...(action === "verify" ? { compared: values.compared } : {}) };
    try {
      await submit.run({ id: receipt.id, action, body }, (idempotencyKey) => mutation.mutateAsync({ receiptId: receipt.id, action, body, idempotencyKey }));
      toast.success(action === "verify" ? "Receipt verified" : "Receipt rejected");
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["compared", "note"] }).message);
    }
  };
  const onReject = () => {
    const note = form.getValues("note").trim();
    if (note.length < 3) {
      form.setError("note", { message: "Say why the receipt is rejected" });
      return;
    }
    void send("reject", { ...form.getValues(), note });
  };
  const difference = compareMoney(receipt.amount, request.released);

  return (
    <form onSubmit={form.handleSubmit((v) => send("verify", v))} noValidate className="flex w-full flex-col gap-3" aria-label={`Check receipt of ${formatMoney(receipt.amount)}`}>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        {(
          [
            ["Requested", request.amount],
            ["Released", request.released],
            ["This receipt", receipt.amount],
          ] as const
        ).map(([label, amount]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-semibold tabular-nums">{formatMoney(amount)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">
        {difference === 0 ? "The receipt matches the cash released." : difference < 0 ? "The receipt is less than the cash released." : "The receipt is more than the cash released."}
      </p>
      <div className="flex min-h-11 items-center gap-3">
        <Controller
          control={form.control}
          name="compared"
          render={({ field }) => (
            <Checkbox
              id={id("compared")}
              className="size-6"
              checked={field.value}
              disabled={!opened}
              aria-invalid={errors.compared ? true : undefined}
              aria-describedby={errors.compared ? id("compared-error") : undefined}
              onCheckedChange={(c) => field.onChange(c === true)}
            />
          )}
        />
        <Label htmlFor={id("compared")}>{opened ? "I opened this receipt and compared it with the request" : "Open the receipt first"}</Label>
      </div>
      {errors.compared ? (
        <p id={id("compared-error")} role="alert" className="text-sm text-destructive">
          {errors.compared.message}
        </p>
      ) : null}
      <FormRow id={id("note")} label="Note (required to reject)" error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria(id("note"), errors.note?.message)} {...form.register("note")} />
      </FormRow>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="sm" disabled={isSubmitting || mutation.isPending}>
          Verify
        </NeedsConnectionButton>
        <NeedsConnectionButton type="button" size="sm" variant="outline" onClick={onReject} disabled={mutation.isPending}>
          Reject
        </NeedsConnectionButton>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

export function ReceiptReview({ receipt, request }: { receipt: Receipt; request: CashRequest }) {
  const me = useMe();
  const [opened, setOpened] = useState(false);
  const Icon = receipt.status === "verified" ? CircleCheckIcon : receipt.status === "rejected" ? CircleXIcon : HourglassIcon;
  return (
    <li className={panelClass("well", "flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm")}>
      <span className="font-semibold tabular-nums">{formatMoney(receipt.amount)}</span>
      <Badge variant={receipt.status === "verified" ? "success" : receipt.status === "rejected" ? "destructive" : "warning"}>
        <Icon aria-hidden="true" />
        {receipt.status === "submitted" ? "Waiting for verification" : receipt.status === "verified" ? `Verified${receipt.verified_by_name ? ` · ${receipt.verified_by_name}` : ""}` : "Rejected"}
      </Badge>
      <StoredFileLink url={receipt.file_url} label="Open receipt" onOpen={() => setOpened(true)} />
      {receipt.status === "submitted" ? (
        <RequirePermission perm="receipt.verify">
          {me?.name === request.requested_by_name ? (
            <p className="text-muted-foreground">You received this cash: someone else checks the receipt.</p>
          ) : (
            <ReviewForm receipt={receipt} request={request} opened={opened} />
          )}
        </RequirePermission>
      ) : null}
    </li>
  );
}
