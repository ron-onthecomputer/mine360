import { zodResolver } from "@hookform/resolvers/zod";
import { harareLocalToIso, harareNowLocal } from "@mine360/domain";
import { ProblemReportForm as ProblemReportFormSchema, type CreateProblemReportRequest } from "@mine360/schemas";
import {
  Button,
  buttonVariants,
  Checkbox,
  CHOICE_TILE_CLASS,
  cn,
  type DevicePosition,
  fieldAria,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FormRow,
  getDevicePosition,
  Input,
  Label,
  MEDIA_CLASS,
  NativeSelect,
  NativeSelectOption,
  PositionError,
  RadioGroup,
  RadioGroupItem,
  Textarea,
} from "@mine360/ui";
import { CameraIcon, LoaderCircleIcon, MapPinIcon, SaveIcon, XIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { v7 as uuidv7 } from "uuid";
import { useOutbox } from "../outbox-context";
import { compressPhoto } from "../photo";
import { SavedItemStatus } from "./saved-item-status";

type LocationState = { kind: "off" } | { kind: "finding" } | { kind: "found"; position: DevicePosition } | { kind: "failed"; message: string };

const KINDS = [
  ["breakdown", "Machine breakdown"],
  ["unsafe_condition", "Unsafe condition"],
  ["problem", "Something else"],
] as const;

const blank = () => ({
  kind: "problem" as const,
  equipment_id: "",
  description: "",
  occurred_at: harareNowLocal(),
  share_location: false,
  photo: undefined,
  not_after: harareNowLocal(),
});

const summarise = (text: string) => (text.length > 90 ? `${text.slice(0, 87).trimEnd()}…` : text);

/**
 * Report a problem (INV-22): saved on the phone first, then sent by the outbox — works with no
 * signal. Optional photo (compressed on the phone) and optional location.
 */
export interface MachineOption {
  id: string;
  code: string;
}

export function ProblemReportForm({ machines = [] }: { machines?: readonly MachineOption[] }) {
  const { outbox, ready } = useOutbox();
  const ids = useId();
  const [location, setLocation] = useState<LocationState>({ kind: "off" });
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  const form = useForm<ProblemReportFormSchema>({
    resolver: zodResolver(ProblemReportFormSchema),
    defaultValues: { ...blank(), machine_known: machines.length > 0 },
  });
  // The machine list may arrive after the form opened.
  useEffect(() => form.setValue("machine_known", machines.length > 0), [form, machines.length]);
  const kind = useWatch({ control: form.control, name: "kind" });
  const { errors, isSubmitting } = form.formState;
  const photo = useWatch({ control: form.control, name: "photo" });

  const findLocation = async () => {
    setLocation({ kind: "finding" });
    try {
      setLocation({ kind: "found", position: await getDevicePosition({ timeoutMs: 15_000 }) });
    } catch (error) {
      setLocation({ kind: "failed", message: error instanceof PositionError ? error.message : "Location not available." });
      form.setValue("share_location", false);
    }
  };

  const onPhoto = async (file: File | undefined) => {
    setPhotoError(null);
    if (!file) return;
    setPhotoBusy(true);
    try {
      const compressed = await compressPhoto(file);
      form.setValue("photo", compressed.dataUrl, { shouldValidate: true });
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : "The photo could not be added.");
    } finally {
      setPhotoBusy(false);
    }
  };

  const onSubmit = form.handleSubmit(async (values) => {
    if (!outbox) return;
    const position = values.share_location && location.kind === "found" ? location.position : null;
    const payload: CreateProblemReportRequest = {
      client_id: uuidv7(),
      // CONTRACT-PROPOSAL (CQ-36): breakdown / unsafe condition / other problem.
      kind: values.kind,
      ...(values.equipment_id ? { equipment_id: values.equipment_id } : {}),
      description: values.description.trim(),
      occurred_at: harareLocalToIso(values.occurred_at),
      ...(values.photo ? { photo: values.photo } : {}),
      ...(position ? { lat: position.lat, lon: position.lon } : {}),
    };
    const item = await outbox.enqueue("problem-reports", payload, summarise(payload.description));
    setSavedId(item.id);
    setLocation({ kind: "off" });
    form.reset({ ...blank(), machine_known: machines.length > 0 });
  });

  const id = (name: string) => `${ids}-${name}`;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <FieldSet>
        <FieldLegend className="text-sm font-semibold">What kind of problem?</FieldLegend>
        <Controller
          control={form.control}
          name="kind"
          render={({ field }) => (
            <RadioGroup value={field.value} onValueChange={field.onChange} className="grid gap-2 sm:grid-cols-3">
              {KINDS.map(([value, label]) => (
                <FieldLabel
                  key={value}
                  htmlFor={id(`kind-${value}`)}
                  className={CHOICE_TILE_CLASS}
                >
                  <RadioGroupItem id={id(`kind-${value}`)} value={value} />
                  {label}
                </FieldLabel>
              ))}
            </RadioGroup>
          )}
        />
      </FieldSet>
      {machines.length > 0 ? (
        <FormRow
          id={id("equipment_id")}
          label={kind === "breakdown" ? "Which machine broke down?" : "Machine (if it is about one)"}
          error={errors.equipment_id?.message}
        >
          <NativeSelect className="h-control-lg w-full" {...fieldAria(id("equipment_id"), errors.equipment_id?.message)} {...form.register("equipment_id")}>
            <NativeSelectOption value="">{kind === "breakdown" ? "Choose the machine" : "No machine"}</NativeSelectOption>
            {machines.map((m) => (
              <NativeSelectOption key={m.id} value={m.id}>
                {m.code}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
      ) : null}
      <FormRow id={id("description")} label="What is the problem?" error={errors.description?.message}>
        <Textarea rows={4} {...fieldAria(id("description"), errors.description?.message)} {...form.register("description")} />
      </FormRow>

      <FormRow id={id("occurred_at")} label="When did it happen?" error={errors.occurred_at?.message} hint="Africa/Harare time">
        <Input type="datetime-local" className="h-control-lg" {...fieldAria(id("occurred_at"), errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
      </FormRow>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold">Photo (optional)</span>
        {photo ? (
          <div className="flex items-start gap-3">
            <img src={photo} alt="Photo to send with the report" className={cn("h-28 w-auto", MEDIA_CLASS)} />
            <Button type="button" variant="outline" className="h-control" onClick={() => form.setValue("photo", undefined)}>
              <XIcon aria-hidden="true" />
              Remove photo
            </Button>
          </div>
        ) : (
          <Label htmlFor={id("photo")} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-fit cursor-pointer focus-within:ring-3 focus-within:ring-ring")}>
            {photoBusy ? <LoaderCircleIcon aria-hidden="true" className="size-5 animate-spin" /> : <CameraIcon aria-hidden="true" className="size-5" />}
            {photoBusy ? "Preparing photo…" : "Take or choose a photo"}
            <input
              id={id("photo")}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={photoBusy}
              onChange={(e) => {
                void onPhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </Label>
        )}
        {photoError ? <p className="text-sm font-medium text-destructive" role="alert">{photoError}</p> : null}
        <p className="text-xs text-muted-foreground">Photos are made smaller on the phone (up to 1600 px) so they send on a weak signal.</p>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex min-h-11 items-center gap-3">
          <Controller
            control={form.control}
            name="share_location"
            render={({ field }) => (
              <Checkbox
                id={id("share_location")}
                checked={field.value}
                className="size-6"
                onCheckedChange={(checked) => {
                  field.onChange(checked === true);
                  if (checked === true) void findLocation();
                  else setLocation({ kind: "off" });
                }}
              />
            )}
          />
          <Label htmlFor={id("share_location")} className="text-base">
            Add my location
          </Label>
        </div>
        {location.kind === "finding" ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircleIcon aria-hidden="true" className="size-4 animate-spin" />
            Finding your location…
          </p>
        ) : null}
        {location.kind === "found" ? (
          <p className="flex items-center gap-2 text-sm">
            <MapPinIcon aria-hidden="true" className="size-4" />
            Location added (accuracy ±{location.position.accuracyM} m)
          </p>
        ) : null}
        {location.kind === "failed" ? <p className="text-sm font-medium text-destructive" role="alert">{location.message} The report can still be sent without it.</p> : null}
      </div>

      <Button type="submit" className="h-control-lg w-full text-base" disabled={!ready || isSubmitting || photoBusy || location.kind === "finding"}>
        <SaveIcon aria-hidden="true" />
        Save and send report
      </Button>
      <SavedItemStatus itemId={savedId} what="Report" />
    </form>
  );
}
