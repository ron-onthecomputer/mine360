import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, problemMessage, useAcknowledgeProblemReportMutation, useIdempotentSubmit, useResolveProblemReportMutation } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import { ResolveProblemForm, type ProblemReport } from "@mine360/schemas";
import { Button, fieldAria, FormRow, NeedsConnectionButton, panelClass, SaveStateIndicator, Textarea, toast } from "@mine360/ui";
import { useState } from "react";
import { useForm } from "react-hook-form";

function ResolveForm({ report, onDone }: { report: ProblemReport; onDone: () => void }) {
  const form = useForm<ResolveProblemForm>({ resolver: zodResolver(ResolveProblemForm), defaultValues: { note: "" } });
  const mutation = useResolveProblemReportMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const { errors, isSubmitting } = form.formState;
  const id = `resolve-${report.id}`;
  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { note: v.note };
    try {
      // INV-23: needs the server; INV-09: the same key on Retry.
      await submit.run({ id: report.id, body }, (idempotencyKey) => mutation.mutateAsync({ problemReportId: report.id, body, idempotencyKey }));
      toast.success("Problem marked as resolved");
      onDone();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["note"] }).message);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate className={panelClass("well", "flex flex-col gap-3")}>
      <FormRow id={id} label="What was done to fix it?" error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria(id, errors.note?.message)} {...form.register("note")} />
      </FormRow>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Mark resolved"}
        </NeedsConnectionButton>
        <Button type="button" size="lg" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

/** "Seen — on my way" (ADD-14): the reporter is told who saw it. */
function SeenButton({ report }: { report: ProblemReport }) {
  const mutation = useAcknowledgeProblemReportMutation();
  const submit = useIdempotentSubmit();
  return (
    <NeedsConnectionButton
      size="lg"
      variant="outline"
      disabled={mutation.isPending}
      onClick={() =>
        void submit
          .run({ id: report.id }, (idempotencyKey) => mutation.mutateAsync({ problemReportId: report.id, idempotencyKey }))
          .then(() => toast.success("The reporter can see you are on it"))
          .catch((error: unknown) => toast.error(problemMessage(error).detail || "Not saved"))
      }
    >
      Seen — on my way
    </NeedsConnectionButton>
  );
}

/** Resolution history or the "Resolve" action (CQ-41). An open breakdown keeps the machine "broken". */
export function ResolveProblem({ report }: { report: ProblemReport }) {
  const [open, setOpen] = useState(false);
  if (report.status === "resolved") {
    return (
      <p className="text-sm">
        Resolved by {report.resolved_by_name ?? "—"}
        {report.resolved_at ? ` at ${formatHarare(report.resolved_at)}` : ""}
        {report.resolution_note ? ` — "${report.resolution_note}"` : ""}
      </p>
    );
  }
  return (
    <RequirePermission perm="problem.resolve">
      {report.acknowledged_by_name ? (
        <p className="text-sm">
          Seen by {report.acknowledged_by_name}
          {report.acknowledged_at ? ` at ${formatHarare(report.acknowledged_at)}` : ""}
        </p>
      ) : null}
      {open ? (
        <ResolveForm report={report} onDone={() => setOpen(false)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {report.acknowledged_by_name ? null : <SeenButton report={report} />}
          <NeedsConnectionButton size="lg" variant="outline" onClick={() => setOpen(true)} aria-label={`Resolve: ${report.description}`}>
            Resolve
          </NeedsConnectionButton>
        </div>
      )}
    </RequirePermission>
  );
}
