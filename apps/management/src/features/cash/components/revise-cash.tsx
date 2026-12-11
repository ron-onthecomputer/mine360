import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useIdempotentSubmit, useReviseCashRequestMutation } from "@mine360/api-client";
import { ReviseCashRequestForm, type CashRequest } from "@mine360/schemas";
import { Button, fieldAria, FormRow, Input, NeedsConnectionButton, panelClass, SaveStateIndicator, Textarea, toast } from "@mine360/ui";
import { useForm, type UseFormReturn } from "react-hook-form";
import { linesBody, type LinesForm } from "../lib/lines";
import { CashLinesFields } from "./cash-lines-fields";

function initialValues(request: CashRequest): ReviseCashRequestForm {
  const lines = request.lines?.length
    ? request.lines.map((l) => ({ description: l.description, amount: l.amount.amount, quantity: l.quantity ? String(l.quantity) : "", unit: l.unit ?? "" }))
    : [{ description: request.purpose, amount: request.amount.amount, quantity: "", unit: "" }];
  return {
    purpose: request.purpose,
    supplier: request.supplier ?? "",
    lines,
    charges: (request.charges ?? []).map((c) => ({ kind: c.kind, description: c.description ?? "", amount: c.amount.amount })),
    reason: "",
  };
}

/**
 * ADD-63: change a request before release. A change to the amount, items, charges, supplier or
 * purpose makes a new version that needs fresh approval; earlier versions and approvals stay in the
 * Activity History. The reason is required.
 */
export function ReviseCashForm({ request, onDone }: { request: CashRequest; onDone: () => void }) {
  const form = useForm<ReviseCashRequestForm>({ resolver: zodResolver(ReviseCashRequestForm), defaultValues: initialValues(request) });
  const { errors, isSubmitting } = form.formState;
  const mutation = useReviseCashRequestMutation();
  const submit = useIdempotentSubmit();
  const currency = request.amount.currency;
  const id = `revise-${request.id}`;

  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      reason: v.reason,
      purpose: v.purpose,
      ...(v.supplier?.trim() ? { supplier: v.supplier.trim() } : {}),
      ...linesBody(v, currency),
    };
    try {
      // INV-09: one key per submission, reused on Retry. INV-23: needs the server.
      const saved = await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ cashRequestId: request.id, body, idempotencyKey }));
      toast.success(saved?.state === "approved" ? `Changed (version ${saved.version}): within the budget, approved at once.` : `Changed (version ${saved?.version ?? ""}): it needs fresh approval.`);
      onDone();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["reason", "purpose", "supplier"] });
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate aria-label={`Change ${request.purpose}`} className={panelClass("well", "flex flex-col gap-4 p-4")}>
      <p className="text-sm">
        Changing the amount, items, charges, supplier or purpose makes <span className="font-semibold">version {(request.version ?? 1) + 1}</span>, which needs fresh approval. Approvals of
        this version stay in the history.
      </p>
      <FormRow id={`${id}-purpose`} label="What is the cash for?" error={errors.purpose?.message}>
        <Textarea rows={2} {...fieldAria(`${id}-purpose`, errors.purpose?.message, true)} {...form.register("purpose")} />
      </FormRow>
      <FormRow id={`${id}-supplier`} label="Supplier (optional)" error={errors.supplier?.message}>
        <Input autoComplete="off" {...fieldAria(`${id}-supplier`, errors.supplier?.message)} {...form.register("supplier")} />
      </FormRow>
      <CashLinesFields form={form as unknown as UseFormReturn<LinesForm>} currency={currency} idPrefix={id} />
      <FormRow id={`${id}-reason`} label="Why does the request change?" error={errors.reason?.message}>
        <Textarea rows={2} {...fieldAria(`${id}-reason`, errors.reason?.message, true)} {...form.register("reason")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Save the change"}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}
