import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useCreateShiftMutation, useIdempotentSubmit, useSections, useShifts } from "@mine360/api-client";
import { useMe } from "@mine360/auth";
import { formatHarare, formatQty, harareLocalToIso, harareToday, SHIFT_KIND_LABELS, shiftLabel } from "@mine360/domain";
import { SHIFT_KINDS, ShiftPlanForm, type CreateShiftRequest, type ShiftPlanFormValues } from "@mine360/schemas";
import {
  Checkbox,
  CHOICE_TILE_CLASS,
  EmptyState,
  fieldAria,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FormRow,
  Input,
  Label,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  RadioGroup,
  RadioGroupItem,
  SaveStateIndicator,
  Skeleton,
  Textarea,
  toast,
} from "@mine360/ui";
import { CalendarDaysIcon } from "lucide-react";
import { useState } from "react";
import { Controller, useForm, type FieldPath } from "react-hook-form";

const FIELDS: FieldPath<ShiftPlanForm>[] = ["date", "kind", "section_ids", "notes"];
/** #40: the usual hours, a starting point the supervisor changes freely. */
const USUAL: Record<"day" | "night", [string, string]> = { day: ["06:00", "18:00"], night: ["18:00", "06:00"] };

/** "2026-11-28" + "18:00" → ISO; a finish not after the start is on the next day. */
function plannedTimes(date: string, start: string, finish: string): { starts_at: string; ends_at: string } {
  const startsAt = harareLocalToIso(`${date}T${start}`);
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const finishDate = finish > start ? date : next.toISOString().slice(0, 10);
  return { starts_at: startsAt, ends_at: harareLocalToIso(`${finishDate}T${finish}`) };
}

/** Plan a day or night shift for my sections (ADD-15). The Project Manager sets the targets. */
function PlanForm({ sectionIds, sectionName }: { sectionIds: string[]; sectionName: (id: string) => string }) {
  const today = harareToday();
  const blank = (): ShiftPlanForm => ({
    date: today, kind: "day", section_ids: sectionIds.length === 1 ? sectionIds : [], notes: "", start_time: USUAL.day[0], finish_time: USUAL.day[1],
    min_date: today,
  });
  const form = useForm<ShiftPlanForm, unknown, ShiftPlanFormValues>({ resolver: zodResolver(ShiftPlanForm), defaultValues: blank() });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateShiftMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const sectionError = errors.section_ids?.message ?? errors.section_ids?.root?.message;

  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body: CreateShiftRequest = {
      date: v.date, kind: v.kind, section_ids: v.section_ids, ...plannedTimes(v.date, v.start_time, v.finish_time),
      ...(v.notes ? { notes: v.notes } : {}),
    };
    try {
      // INV-09: one key per submission, reused on Retry. INV-23: needs the server.
      const shift = await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success(`${shiftLabel(shift)} planned for ${formatHarare(shift.starts_at, "weekday-date")}`);
      form.reset(blank());
      submit.reset();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: FIELDS }).message);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Plan a shift" className={panelClass("card", "flex flex-col gap-4")}>
      <FormRow id="plan-date" label="Date (the night shift ends the next morning)" error={errors.date?.message}>
        <Input type="date" min={today} {...fieldAria("plan-date", errors.date?.message)} {...form.register("date")} />
      </FormRow>
      <FieldSet>
        <FieldLegend className="text-sm font-semibold">Shift</FieldLegend>
        <Controller
          control={form.control}
          name="kind"
          render={({ field }) => (
            <RadioGroup
              value={field.value}
              onValueChange={(k: "day" | "night") => {
                field.onChange(k);
                form.setValue("start_time", USUAL[k][0]);
                form.setValue("finish_time", USUAL[k][1]);
              }}
              className="grid gap-2 sm:grid-cols-2"
            >
              {SHIFT_KINDS.map((k) => (
                <FieldLabel key={k} htmlFor={`plan-kind-${k}`} className={CHOICE_TILE_CLASS}>
                  <RadioGroupItem id={`plan-kind-${k}`} value={k} />
                  {SHIFT_KIND_LABELS[k]}
                </FieldLabel>
              ))}
            </RadioGroup>
          )}
        />
      </FieldSet>
      {/* #40: mines have no fixed hours; the actual start and end are recorded on the day. */}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow id="plan-start" label="Planned start" error={errors.start_time?.message}>
          <Input type="time" {...fieldAria("plan-start", errors.start_time?.message)} {...form.register("start_time")} />
        </FormRow>
        <FormRow id="plan-finish" label="Planned finish" error={errors.finish_time?.message} hint="Earlier than the start means the next morning.">
          <Input type="time" {...fieldAria("plan-finish", errors.finish_time?.message)} {...form.register("finish_time")} />
        </FormRow>
      </div>
      <fieldset aria-describedby={sectionError ? "plan-sections-error" : undefined} className="flex flex-col gap-2">
        <legend className="text-sm font-semibold">My sections in this shift</legend>
        <Controller
          control={form.control}
          name="section_ids"
          render={({ field }) => (
            <div className="flex flex-wrap gap-4">
              {sectionIds.map((id) => (
                <div key={id} className="flex min-h-11 items-center gap-2">
                  <Checkbox
                    id={`plan-section-${id}`}
                    className="size-6"
                    checked={field.value.includes(id)}
                    onCheckedChange={(on) => field.onChange(on ? [...field.value, id] : field.value.filter((x) => x !== id))}
                  />
                  <Label htmlFor={`plan-section-${id}`}>{sectionName(id)}</Label>
                </div>
              ))}
            </div>
          )}
        />
        {sectionError ? (
          <p id="plan-sections-error" role="alert" className="text-sm font-medium text-destructive">
            {sectionError}
          </p>
        ) : null}
      </fieldset>
      <FormRow id="plan-notes" label="Notes for the crew (optional)" error={errors.notes?.message}>
        <Textarea rows={2} {...fieldAria("plan-notes", errors.notes?.message)} {...form.register("notes")} />
      </FormRow>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Plan shift"}
        </NeedsConnectionButton>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

export function PlanShiftPage() {
  const me = useMe();
  const today = harareToday();
  const shifts = useShifts({ from: today, limit: 50 });
  const sections = useSections();
  const sectionName = (id: string) => sections.data?.items.find((s) => s.id === id)?.name ?? id;
  const sectionIds = me?.section_ids ?? [];
  const upcoming = [...(shifts.data?.items ?? [])].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Plan a shift"
        description="Plan shifts for your sections with their planned hours. On the day you record when the shift actually starts and ends. The Project Manager sets the targets."
      />
      {sectionIds.length === 0 ? <EmptyState title="You have no sections" /> : <PlanForm sectionIds={sectionIds} sectionName={sectionName} />}
      <section aria-labelledby="upcoming-title" className="flex flex-col gap-3">
        <h2 id="upcoming-title" className="text-lg font-medium">
          Planned shifts
        </h2>
        {shifts.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : upcoming.length === 0 ? (
          <EmptyState icon={CalendarDaysIcon} title="Nothing planned from today" />
        ) : (
          <ul className="flex flex-col gap-3" aria-label="Planned shifts">
            {upcoming.map((s) => (
              <li key={s.id} className={panelClass("card", "flex flex-col gap-1")}>
                <p className="font-medium">
                  {formatHarare(s.starts_at, "weekday-date")} · {shiftLabel(s)}
                </p>
                <p className="text-sm">{s.section_ids.map(sectionName).join(", ")}</p>
                <p className="text-sm text-muted-foreground">
                  Target: {formatQty(s.target_t, "t") ?? "not set yet by the Project Manager"} · planned by {s.planned_by_name}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
