import { zodResolver } from "@hookform/resolvers/zod";
import { useActionSubmit, useRecordProblemLossMutation, useUsers } from "@mine360/api-client";
import { RequirePermission, usePermission } from "@mine360/auth";
import { harareLocalToIso, isoToHarareLocal } from "@mine360/domain";
import { ProblemLossForm, type ProblemReport } from "@mine360/schemas";
import { Button, fieldAria, ProblemLossDetails, FormRow, Input, NativeSelect, NativeSelectOption, NeedsConnectionButton, panelClass, SaveStateIndicator, Textarea, toast } from "@mine360/ui";
import { useState } from "react";
import { useForm } from "react-hook-form";

function LossForm({ report, onDone }: { report: ProblemReport; onDone: () => void }) {
  const canListPeople = usePermission("user.manage");
  const people = (useUsers({ limit: 200 }, { enabled: canListPeople }).data?.items ?? []).filter((u) => u.active);
  const loss = report.loss;
  const form = useForm<ProblemLossForm>({
    resolver: zodResolver(ProblemLossForm),
    defaultValues: {
      cause: loss?.cause ?? "",
      affected: loss?.affected ?? report.equipment_code ?? "",
      owner_id: loss?.owner.id ?? "",
      corrective_action: loss?.corrective_action ?? "",
      expected_resolution_at: loss ? isoToHarareLocal(loss.expected_resolution_at) : "",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useRecordProblemLossMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["cause", "affected", "owner_id", "corrective_action", "expected_resolution_at"] });
  const id = `loss-${report.id}`;
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { cause: v.cause.trim(), affected: v.affected.trim(), owner_id: v.owner_id, corrective_action: v.corrective_action.trim(), expected_resolution_at: harareLocalToIso(v.expected_resolution_at) };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ problemReportId: report.id, body, idempotencyKey }));
    if (saved) {
      toast.success("Cause, owner and fix recorded");
      onDone();
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate aria-label={`Cause and owner: ${report.description}`} className={panelClass("well", "flex flex-col gap-3")}>
      <p className="text-sm text-muted-foreground">Record what is known. Nothing is filled in for you.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormRow id={`${id}-cause`} label="Recorded cause" error={errors.cause?.message}>
          <Input autoComplete="off" {...fieldAria(`${id}-cause`, errors.cause?.message, true)} {...form.register("cause")} />
        </FormRow>
        <FormRow id={`${id}-affected`} label="Machine, place or process affected" error={errors.affected?.message}>
          <Input autoComplete="off" {...fieldAria(`${id}-affected`, errors.affected?.message, true)} {...form.register("affected")} />
        </FormRow>
        <FormRow id={`${id}-owner`} label="Responsible for the fix" error={errors.owner_id?.message}>
          <NativeSelect className="w-full" {...fieldAria(`${id}-owner`, errors.owner_id?.message, true)} {...form.register("owner_id")}>
            <NativeSelectOption value="">Choose…</NativeSelectOption>
            {people.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id={`${id}-when`} label="Expected to be resolved by" error={errors.expected_resolution_at?.message}>
          <Input type="datetime-local" {...fieldAria(`${id}-when`, errors.expected_resolution_at?.message, true)} {...form.register("expected_resolution_at")} />
        </FormRow>
      </div>
      <FormRow id={`${id}-fix`} label="Corrective action" error={errors.corrective_action?.message}>
        <Textarea rows={2} {...fieldAria(`${id}-fix`, errors.corrective_action?.message, true)} {...form.register("corrective_action")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          Save cause and owner
        </NeedsConnectionButton>
        <Button type="button" size="lg" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

export function ProblemLoss({ report }: { report: ProblemReport }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <ProblemLossDetails report={report} />
      <RequirePermission perm="problem.resolve">
        {open ? (
          <LossForm report={report} onDone={() => setOpen(false)} />
        ) : (
          <Button type="button" variant="outline" className="self-start" onClick={() => setOpen(true)}>
            {report.loss ? "Change cause and owner" : "Record cause and owner"}
          </Button>
        )}
      </RequirePermission>
    </div>
  );
}
