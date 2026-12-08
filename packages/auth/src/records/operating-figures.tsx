import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, normaliseError, useCreateOperatingProfileMutation, useIdempotentSubmit } from "@mine360/api-client";
import { harareLocalToIso, harareNowLocal, isoToHarareLocal } from "@mine360/domain";
import {
  OperatingProfileForm,
  type CreateOperatingProfileRequest,
  type Equipment,
  type OperatingProfile,
  type OperatingProfileFormValues,
} from "@mine360/schemas";
import { Alert, AlertDescription, AlertTitle, Button, fieldAria, FormRow, Input, NeedsConnectionButton, SaveStateIndicator, Textarea, toast } from "@mine360/ui";
import { ShieldAlertIcon } from "lucide-react";
import { useState } from "react";
import { useForm, type FieldPath } from "react-hook-form";

type FormInput = OperatingProfileForm;

const NUMBER_FIELDS: { name: FieldPath<FormInput>; label: string; required: boolean }[] = [
  { name: "tank_capacity_l", label: "Tank capacity (L)", required: true },
  { name: "bucket_size_m3", label: "Bucket size (m³)", required: false },
  { name: "typical_fill_pct", label: "Typical fill (%)", required: false },
  { name: "travel_fuel_l_per_km", label: "Travel fuel (L/km)", required: true },
  { name: "travel_speed_kmh", label: "Travel speed (km/h)", required: true },
  { name: "working_fuel_l_per_h", label: "Working fuel (L/h)", required: true },
  { name: "idle_fuel_l_per_h", label: "Idle fuel (L/h)", required: true },
  { name: "normal_cycle_s", label: "Normal cycle (s)", required: false },
  { name: "min_reserve_l", label: "Minimum reserve (L)", required: true },
  { name: "material_density_t_per_m3", label: "Material density (t/m³)", required: false },
];

const FIELDS = [...NUMBER_FIELDS.map((f) => f.name), "valid_from", "figures_source"] as FieldPath<FormInput>[];

function defaults(current: OperatingProfile | null, equipment: Equipment): FormInput {
  const num = (v: number | null | undefined) => (typeof v === "number" ? v : Number.NaN);
  return {
    valid_from: harareNowLocal(),
    tank_capacity_l: current?.tank_capacity_l ?? equipment.tank_capacity_l,
    bucket_size_m3: num(current?.bucket_size_m3),
    typical_fill_pct: num(current?.typical_fill_pct),
    travel_fuel_l_per_km: num(current?.travel_fuel_l_per_km),
    travel_speed_kmh: num(current?.travel_speed_kmh),
    working_fuel_l_per_h: num(current?.working_fuel_l_per_h),
    idle_fuel_l_per_h: num(current?.idle_fuel_l_per_h),
    normal_cycle_s: num(current?.normal_cycle_s),
    min_reserve_l: num(current?.min_reserve_l),
    material_density_t_per_m3: num(current?.material_density_t_per_m3),
    figures_source: "",
    not_before: current ? isoToHarareLocal(current.valid_from) : undefined,
  };
}

export interface NewProfileFormProps {
  equipment: Equipment;
  current: OperatingProfile | null;
  checkerName: string;
  onDone: () => void;
}

/**
 * Adds a new version of the operating figures (the old ones stay as they were). The tank size
 * belongs to the machine register: if it differs, the server answers TANK_MISMATCH and the
 * Project Manager must resolve it in the register — this form never changes the machine (INV-04).
 */
export function NewProfileForm({ equipment, current, checkerName, onDone }: NewProfileFormProps) {
  const form = useForm<FormInput, unknown, OperatingProfileFormValues>({
    resolver: zodResolver(OperatingProfileForm),
    defaultValues: defaults(current, equipment),
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateOperatingProfileMutation();
  const submit = useIdempotentSubmit();
  const [tankMismatch, setTankMismatch] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const err = (name: string) => (errors as Record<string, { message?: string } | undefined>)[name]?.message;

  const onSubmit = form.handleSubmit(async (v) => {
    setTankMismatch(null);
    setMessage(null);
    const body: CreateOperatingProfileRequest = {
      valid_from: harareLocalToIso(v.valid_from),
      tank_capacity_l: v.tank_capacity_l,
      travel_fuel_l_per_km: v.travel_fuel_l_per_km,
      travel_speed_kmh: v.travel_speed_kmh,
      working_fuel_l_per_h: v.working_fuel_l_per_h,
      idle_fuel_l_per_h: v.idle_fuel_l_per_h,
      min_reserve_l: v.min_reserve_l,
      figures_source: v.figures_source.trim(),
      ...(v.bucket_size_m3 !== undefined ? { bucket_size_m3: v.bucket_size_m3 } : {}),
      ...(v.typical_fill_pct !== undefined ? { typical_fill_pct: v.typical_fill_pct } : {}),
      ...(v.normal_cycle_s !== undefined ? { normal_cycle_s: v.normal_cycle_s } : {}),
      ...(v.material_density_t_per_m3 !== undefined ? { material_density_t_per_m3: v.material_density_t_per_m3 } : {}),
    };
    const variables = { equipmentId: equipment.id, body };
    try {
      await submit.run(variables, (idempotencyKey) => mutation.mutateAsync({ ...variables, idempotencyKey }));
      toast.success(`New operating figures saved for ${equipment.code}`);
      onDone();
    } catch (error) {
      const problem = normaliseError(error);
      const result = applyServerErrors(error, form.setError, { fields: FIELDS, codeFields: { TANK_MISMATCH: "tank_capacity_l" } });
      if (problem.code === "TANK_MISMATCH") {
        // INV-04: say who resolves it; offer no way to change the machine record from here.
        setTankMismatch(problem.detail || `The register's tank size for ${equipment.code} differs.`);
        submit.reset();
      } else {
        setMessage(result.message);
      }
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label={`New operating figures for ${equipment.code}`}>
      {tankMismatch ? (
        <Alert variant="warning" role="alert">
          <ShieldAlertIcon aria-hidden="true" />
          <AlertTitle>Tank size does not match the machine register — a Site manager must resolve it in the register</AlertTitle>
          <AlertDescription>
            {tankMismatch} The register keeps {equipment.tank_capacity_l} L until a Site manager checks the machine and corrects the
            register. These figures were not saved.
          </AlertDescription>
        </Alert>
      ) : null}
      <FormRow id="op-valid-from" label="Valid from" error={err("valid_from")} hint="Africa/Harare time. Shifts released before this keep the figures they were released with.">
        <Input type="datetime-local" {...fieldAria("op-valid-from", err("valid_from"), true)} {...form.register("valid_from")} />
      </FormRow>
      <div className="grid gap-4 sm:grid-cols-2">
        {NUMBER_FIELDS.map((f) => (
          <FormRow key={f.name} id={`op-${f.name}`} label={f.required ? f.label : `${f.label} — optional`} error={err(f.name)}>
            <Input
              type="number"
              step="any"
              inputMode="decimal"
              {...fieldAria(`op-${f.name}`, err(f.name))}
              {...form.register(f.name, { valueAsNumber: true })}
            />
          </FormRow>
        ))}
      </div>
      <FormRow id="op-source" label="Where the figures come from" error={err("figures_source")}>
        <Textarea rows={2} {...fieldAria("op-source", err("figures_source"))} {...form.register("figures_source")} />
      </FormRow>
      <p className="text-sm">
        <span className="text-muted-foreground">Checked by: </span>
        <span className="font-medium">{checkerName}</span> <span className="text-muted-foreground">(recorded as you when saved)</span>
      </p>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" && !tankMismatch ? "Retry saving" : "Save new version"}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}
