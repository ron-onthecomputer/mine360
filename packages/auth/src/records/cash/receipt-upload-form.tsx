import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useIdempotentSubmit, useUploadReceiptMutation } from "@mine360/api-client";
import { compressPhoto } from "@mine360/offline";
import { ReceiptUploadForm, type CashRequest } from "@mine360/schemas";
import { Button, buttonVariants, cn, fieldAria, FormRow, Input, Label, MEDIA_CLASS, NeedsConnectionButton, panelClass, SaveStateIndicator, toast } from "@mine360/ui";
import { CameraIcon, LoaderCircleIcon, UploadIcon, XIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";

/**
 * Upload a receipt against one of my released cash requests. Online only (it is checked by the
 * cashier): "Needs connection" offline; "Not saved — Retry" reuses the same Idempotency-Key.
 */
export function ReceiptUploadFormCard({ request }: { request: CashRequest }) {
  const ids = useId();
  const id = (name: string) => `${ids}-${name}`;
  const mutation = useUploadReceiptMutation();
  const submit = useIdempotentSubmit();
  const [preparing, setPreparing] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useForm<ReceiptUploadForm>({ resolver: zodResolver(ReceiptUploadForm), defaultValues: { amount: "", kind: "receipt" } });
  const kind = useWatch({ control: form.control, name: "kind" });
  const word = kind === "invoice" ? "invoice" : "receipt";
  const { errors, isSubmitting } = form.formState;
  const file = useWatch({ control: form.control, name: "file" });
  const currency = request.amount.currency;

  const isPdf = file?.type === "application/pdf";
  const preview = useMemo(() => (file && file.type !== "application/pdf" ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const onPhoto = async (picked: File | undefined) => {
    if (!picked) return;
    // ADD-28: a PDF goes as it is (the server checks its content and the 5 MB limit).
    if (picked.type === "application/pdf") {
      form.setValue("file", picked, { shouldValidate: true });
      return;
    }
    setPreparing(true);
    try {
      const compressed = await compressPhoto(picked);
      form.setValue("file", compressed.blob, { shouldValidate: true });
    } catch (error) {
      // A photo the phone cannot shrink is sent as it is while it fits the 5 MB limit.
      if (picked.size <= 5_000_000) form.setValue("file", picked, { shouldValidate: true });
      else form.setError("file", { message: error instanceof Error ? error.message : "The photo could not be added" });
    } finally {
      setPreparing(false);
    }
  };

  const onSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    const body = { file: values.file, amount: { amount: values.amount, currency }, kind: values.kind };
    try {
      await submit.run({ cashRequestId: request.id, body }, (idempotencyKey) =>
        mutation.mutateAsync({ cashRequestId: request.id, body, idempotencyKey }),
      );
      toast.success(`${values.kind === "invoice" ? "Invoice" : "Receipt"} for ${currency} ${values.amount} sent for checking`);
      form.reset({ amount: "", kind: "receipt" });
      submit.reset();
    } catch (error) {
      // Field errors land on their fields (INV-07); anything else is shown above the button.
      const { message } = applyServerErrors(error, form.setError, { fields: ["amount", "file"] });
      setServerError(message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className={panelClass("well", "flex flex-col gap-4")}>
      <h3 className="font-semibold">Add a receipt or invoice</h3>
      <div role="radiogroup" aria-label="Document" className="inline-flex w-fit rounded-xl border bg-muted p-1">
        {(["receipt", "invoice"] as const).map((k) => (
          <Button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            size="sm"
            variant={kind === k ? "default" : "ghost"}
            className="min-h-10 rounded-lg capitalize"
            onClick={() => form.setValue("kind", k)}
          >
            {k}
          </Button>
        ))}
      </div>
      <FormRow id={id("amount")} label={`Amount on the ${word} (${currency})`} error={errors.amount?.message}>
        <Input inputMode="decimal" autoComplete="off" className="h-control-lg" {...fieldAria(id("amount"), errors.amount?.message)} {...form.register("amount")} />
      </FormRow>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold">Photo or PDF of the {word} (5 MB at most)</span>
        {file && isPdf ? (
          <div className="flex items-center gap-3">
            <span className={panelClass("well", "px-3 py-2 text-sm font-medium")}>PDF ready ({Math.ceil(file.size / 1024)} KB)</span>
            <Button type="button" variant="outline" className="h-control" onClick={() => form.resetField("file")}>
              <XIcon aria-hidden="true" />
              Remove
            </Button>
          </div>
        ) : preview ? (
          <div className="flex items-start gap-3">
            <img src={preview} alt={`${word} to upload`} className={cn("h-32 w-auto", MEDIA_CLASS)} />
            <Button
              type="button"
              variant="outline"
              className="h-control"
              onClick={() => {
                form.resetField("file");
              }}
            >
              <XIcon aria-hidden="true" />
              Remove
            </Button>
          </div>
        ) : (
          <Label
            htmlFor={id("file")}
            className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-fit cursor-pointer focus-within:ring-3 focus-within:ring-ring")}
          >
            {preparing ? <LoaderCircleIcon aria-hidden="true" className="size-5 animate-spin" /> : <CameraIcon aria-hidden="true" className="size-5" />}
            {preparing ? "Preparing photo…" : "Take a photo or choose a file"}
            <input
              type="file"
              accept="image/*,application/pdf"
              className="sr-only"
              {...fieldAria(id("file"), errors.file?.message)}
              onChange={(e) => {
                void onPhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </Label>
        )}
        {errors.file?.message ? (
          <p id={`${id("file")}-error`} className="text-sm font-medium text-destructive">
            {errors.file.message}
          </p>
        ) : null}
      </div>
      {serverError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {serverError}
        </p>
      ) : null}
      <NeedsConnectionButton type="submit" className="h-control-lg w-full text-base" disabled={isSubmitting || preparing}>
        <UploadIcon aria-hidden="true" />
        {submit.state === "failed" ? "Retry upload" : `Upload ${word}`}
      </NeedsConnectionButton>
      <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
    </form>
  );
}
