import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useCreateEquipmentMutation, useIdempotentSubmit, useSections } from "@mine360/api-client";
import {
  EQUIPMENT_CATEGORIES,
  RegisterEquipmentForm,
  SITE_WIDE_ROLES,
  type Equipment,
  type RegisterEquipmentFormValues,
} from "@mine360/schemas";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  toast,
} from "@mine360/ui";
import { EQUIPMENT_CATEGORY_LABELS } from "@mine360/domain";
import { useForm, useWatch } from "react-hook-form";
import { useMe } from "../session";

const CATEGORY_LABELS = EQUIPMENT_CATEGORY_LABELS;

export interface RegisterEquipmentDialogProps {
  onClose: () => void;
  /** Called with the new machine, e.g. to open its operating figures next. */
  onCreated?: (machine: Equipment) => void;
}

/**
 * ADD-23: register a machine. Supervisors choose one of their own sections; the operating figures
 * are a separate step (INV-05). Once registered, only the Project Manager changes the tank size (INV-04).
 */
export function RegisterEquipmentDialog({ onClose, onCreated }: RegisterEquipmentDialogProps) {
  const me = useMe();
  const sections = useSections();
  const siteWide = me ? SITE_WIDE_ROLES.includes(me.role) : false;
  const choices = (sections.data?.items ?? []).filter((s) => siteWide || (me?.section_ids ?? []).includes(s.id));
  const form = useForm<RegisterEquipmentForm, unknown, RegisterEquipmentFormValues>({
    resolver: zodResolver(RegisterEquipmentForm),
    defaultValues: { code: "", category: "excavator", make_model: "", tank_capacity_l: Number.NaN, section_id: siteWide ? "" : (me?.section_ids[0] ?? ""), designed_capacity_t: Number.NaN },
  });
  const category = useWatch({ control: form.control, name: "category" });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateEquipmentMutation();
  const submit = useIdempotentSubmit();

  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      code: v.code,
      category: v.category,
      tank_capacity_l: v.tank_capacity_l,
      section_id: v.section_id,
      ...(v.make_model ? { make_model: v.make_model } : {}),
      // ADD-50: a tipper's designed carry capacity (one full trip).
      ...(v.category === "tipper" && v.designed_capacity_t !== undefined && Number.isFinite(v.designed_capacity_t) ? { designed_capacity_t: v.designed_capacity_t } : {}),
    };
    try {
      const machine = await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success(`${machine.code} registered. Add its operating figures next.`);
      onCreated?.(machine);
      onClose();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["code", "category", "make_model", "tank_capacity_l", "section_id", "designed_capacity_t"] });
    }
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label="Register a machine">
          <DialogHeader>
            <DialogTitle>Register a machine</DialogTitle>
            <DialogDescription>
              The machine code is permanent. Operating figures (fuel use, bucket, speed) are added after this. Only a Site manager changes the tank
              size later.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormRow id="eq-code" label="Machine code" error={errors.code?.message} hint="For example TT 04">
              <Input autoCapitalize="characters" className="font-mono uppercase" {...fieldAria("eq-code", errors.code?.message, true)} {...form.register("code")} />
            </FormRow>
            <FormRow id="eq-category" label="Type" error={errors.category?.message}>
              <NativeSelect {...fieldAria("eq-category", errors.category?.message)} {...form.register("category")}>
                {EQUIPMENT_CATEGORIES.map((c) => (
                  <NativeSelectOption key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </FormRow>
            <FormRow id="eq-make" label="Make and model — optional" error={errors.make_model?.message}>
              <Input {...fieldAria("eq-make", errors.make_model?.message)} {...form.register("make_model")} />
            </FormRow>
            <FormRow id="eq-tank" label="Tank capacity (L)" error={errors.tank_capacity_l?.message}>
              <Input type="number" step="any" inputMode="decimal" {...fieldAria("eq-tank", errors.tank_capacity_l?.message)} {...form.register("tank_capacity_l", { valueAsNumber: true })} />
            </FormRow>
            {category === "tipper" ? (
              <FormRow
                id="eq-carry"
                label="Designed load when full (t)"
                error={errors.designed_capacity_t?.message}
                hint="Tippers are filled, so one trip at the gate counts as this many tonnes."
              >
                <Input type="number" step="any" inputMode="decimal" {...fieldAria("eq-carry", errors.designed_capacity_t?.message, true)} {...form.register("designed_capacity_t", { valueAsNumber: true })} />
              </FormRow>
            ) : null}
            <FormRow id="eq-section" label="Section" error={errors.section_id?.message}>
              <NativeSelect {...fieldAria("eq-section", errors.section_id?.message)} {...form.register("section_id")}>
                {siteWide ? <NativeSelectOption value="">Choose a section</NativeSelectOption> : null}
                {choices.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </FormRow>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <NeedsConnectionButton type="submit" disabled={isSubmitting}>
              Register machine
            </NeedsConnectionButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
