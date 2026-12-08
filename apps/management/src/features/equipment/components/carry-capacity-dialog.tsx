import { zodResolver } from "@hookform/resolvers/zod";
import { useSetCarryCapacityMutation } from "@mine360/api-client";
import { CarryCapacityForm, type Equipment } from "@mine360/schemas";
import { fieldAria, FormRow, Input, toast } from "@mine360/ui";
import { useForm } from "react-hook-form";
import { ActionDialog } from "../../shared/components/action-dialog";
import { useActionSubmit } from "../../shared/hooks/use-action-submit";

/** ADD-50: a tipper's designed load when full: one trip counted at the gate stands for this many tonnes. */
export function CarryCapacityDialog({ machine, onClose }: { machine: Equipment; onClose: () => void }) {
  const form = useForm<CarryCapacityForm>({
    resolver: zodResolver(CarryCapacityForm),
    defaultValues: { designed_capacity_t: machine.designed_capacity_t ?? Number.NaN },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useSetCarryCapacityMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["designed_capacity_t"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { designed_capacity_t: v.designed_capacity_t };
    const saved = await action.run({ id: machine.id, body }, (idempotencyKey) => mutation.mutateAsync({ equipmentId: machine.id, body, idempotencyKey }));
    if (saved) {
      toast.success(`${saved.code}: ${saved.designed_capacity_t} t per trip`);
      onClose();
    }
  });
  return (
    <ActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Designed load: ${machine.code}`}
      description="Tippers are filled, so each trip the gate guard counts stands for this many tonnes (an estimate)."
      submitLabel="Save load"
      onSubmit={onSubmit}
      isSubmitting={isSubmitting}
      state={action.state}
      failure={action.failure}
    >
      <FormRow id="carry-t" label="Designed load when full (t)" error={errors.designed_capacity_t?.message}>
        <Input type="number" step="any" inputMode="decimal" {...fieldAria("carry-t", errors.designed_capacity_t?.message, true)} {...form.register("designed_capacity_t", { valueAsNumber: true })} />
      </FormRow>
    </ActionDialog>
  );
}
