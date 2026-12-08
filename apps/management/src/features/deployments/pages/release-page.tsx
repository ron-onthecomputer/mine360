import { zodResolver } from "@hookform/resolvers/zod";
import {
  problemMessage,
  useAttendance,
  useEquipmentList,
  useGeofences,
  useSiteSettings,
  useOperatingProfiles,
  useOreGradings,
  useReleaseDeploymentMutation,
  useShifts,
} from "@mine360/api-client";
import { useMe } from "@mine360/auth";
import {
  formatHarare,
  harareLocalToIso,
  harareToday,
  hoursBetween,
  isoToHarareLocal,
  ORE_GRADE_LABEL_TEXT,
} from "@mine360/domain";
import {
  SITE_WIDE_ROLES,
  ReleaseForm,
  type Equipment,
  type ReleaseDeploymentRequest,
  type Shift,
} from "@mine360/schemas";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Checkbox,
  CHOICE_TILE_CLASS,
  EmptyState,
  ErrorState,
  fieldAria,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  SaveStateIndicator,
  Skeleton,
  Slider,
  Textarea,
  toast,
} from "@mine360/ui";
import {
  CalendarXIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { useNavigate } from "react-router";
import { useTodayShift } from "../../shared/hooks/use-today-shift";
import { ReleasePreviewCard } from "../components/release-preview-card";
import { useActionSubmit } from "../../shared/hooks/use-action-submit";

const FUEL_CHECK_METHODS = [
  "Dipstick",
  "Fuel gauge",
  "Sight glass",
  "Pump meter",
];
const SUPPORT_CATEGORIES = new Set(["loader", "tipper"]);
/** Planned idle time: a slider from 0 to 4 h, 3 h unless the supervisor moves it. */
const IDLE_MAX_H = 4;
const IDLE_DEFAULT_H = 3;

/** Next quarter hour from now, and 7 hours later, as Harare local values. */
function defaultTimes() {
  const quarter = 15 * 60_000;
  const start = Math.ceil(Date.now() / quarter) * quarter;
  return {
    start: isoToHarareLocal(new Date(start).toISOString()),
    finish: isoToHarareLocal(new Date(start + 7 * 3_600_000).toISOString()),
  };
}

function machineLabel(e: Equipment) {
  const parts = [e.code, e.make_model, `${e.tank_capacity_l} L tank`].filter(
    Boolean,
  );
  return `${parts.join(" · ")}${e.status === "deployed" ? " (in use)" : ""}`;
}

interface ReleaseFormViewProps {
  shifts: Shift[];
  equipment: Equipment[];
  defaultShiftId: string;
}

function ReleaseFormView({
  shifts,
  equipment,
  defaultShiftId,
}: ReleaseFormViewProps) {
  const me = useMe();
  const navigate = useNavigate();
  const { sectionName } = useTodayShift();
  const mutation = useReleaseDeploymentMutation();
  const summaryRef = useRef<HTMLDivElement>(null);
  /** The support ids of the last submission, to place "support_equipment_ids[i]" errors (INV-06). */
  const [submittedSupport, setSubmittedSupport] = useState<string[]>([]);
  const [times] = useState(defaultTimes);

  const mySections = (shift: Shift | undefined) =>
    shift && me
      ? shift.section_ids.filter(
          (id) =>
            SITE_WIDE_ROLES.includes(me.role) || me.section_ids.includes(id),
        )
      : [];

  const form = useForm<ReleaseForm>({
    resolver: zodResolver(ReleaseForm),
    defaultValues: {
      shift_id: defaultShiftId,
      section_id:
        mySections(shifts.find((s) => s.id === defaultShiftId))[0] ?? "",
      primary_equipment_id: "",
      operator_id: "",
      support_equipment_ids: [],
      support_unavailable_reason: "",
      planned_start_at: times.start,
      planned_finish_at: times.finish,
      planned_working_h: hoursBetween(times.start, times.finish) ?? 0,
      planned_idle_h: IDLE_DEFAULT_H,
      fuel_check_method: "Dipstick",
      departure_alert_after_min: 15,
      low_fuel_warning_margin_l: 10,
      work_area_id: "",
      expected_output_t: Number.NaN,
      tank_capacity_l: null,
    },
  });
  const geofences = useGeofences({ limit: 200 });
  // Defaults come from the PM's operating rules (Settings, CQ-43) until the supervisor edits them.
  const rules = useSiteSettings().data?.operating_rules;
  useEffect(() => {
    if (!rules) return;
    if (!form.getFieldState("departure_alert_after_min").isDirty)
      form.setValue(
        "departure_alert_after_min",
        rules.default_departure_alert_after_min,
      );
    if (!form.getFieldState("low_fuel_warning_margin_l").isDirty)
      form.setValue(
        "low_fuel_warning_margin_l",
        rules.default_low_fuel_warning_margin_l,
      );
  }, [rules, form]);
  const workAreas = (geofences.data?.items ?? []).filter(
    (g) => g.kind === "work_area",
  );
  const { errors, isSubmitting } = form.formState;
  const action = useActionSubmit({
    setError: form.setError,
    fields: [],
    mapField: (path) => path,
    codeFields: { BOOKING_CONFLICT: "primary_equipment_id", ORE_GRADE_REQUIRED: "work_area_id" },
  });

  const [
    shiftId,
    primaryId,
    supportIds,
    km,
    startAt,
    finishAt,
    idleH,
    fuel,
    tank,
  ] = useWatch({
    control: form.control,
    name: [
      "shift_id",
      "primary_equipment_id",
      "support_equipment_ids",
      "one_way_distance_km",
      "planned_start_at",
      "planned_finish_at",
      "planned_idle_h",
      "fuel_at_release_l",
      "tank_capacity_l",
    ],
  });
  // Planned working time is planned finish − planned start, never typed. Null until the finish is
  // after the start (the finish field shows that error).
  const workingH = hoursBetween(startAt, finishAt);
  useEffect(() => {
    form.setValue("planned_working_h", workingH ?? 0);
  }, [workingH, form]);
  // ADD-43: release waits for the geologist's grading of the work area for that day.
  const releaseDay = typeof startAt === "string" && startAt.length >= 10 ? startAt.slice(0, 10) : harareToday();
  const gradings = useOreGradings({ from: releaseDay, to: releaseDay, limit: 100 });
  const gradingOf = (areaId: string) => gradings.data?.items.find((g) => g.current && g.work_area.id === areaId);
  const [areaId] = useWatch({ control: form.control, name: ["work_area_id"] });
  const areaGrading = areaId ? gradingOf(areaId) : undefined;
  const shift = shifts.find((s) => s.id === shiftId);
  const crew = useAttendance(
    shiftId,
    { limit: 200 },
    { enabled: Boolean(shiftId) },
  );
  const profiles = useOperatingProfiles(primaryId, undefined, {
    enabled: Boolean(primaryId),
  });
  const now = new Date().toISOString();
  const profile =
    profiles.data?.items
      .filter((p) => p.valid_from <= now)
      .sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0] ?? null;

  const excavators = equipment.filter((e) => e.category === "excavator");
  const supportMachines = equipment.filter((e) =>
    SUPPORT_CATEGORIES.has(e.category),
  );

  useEffect(() => {
    if (action.failure) summaryRef.current?.focus();
  }, [action.failure]);

  const supportError = (equipmentId: string): string | undefined => {
    const index = submittedSupport.indexOf(equipmentId);
    const list = errors.support_equipment_ids as unknown as
      | Record<number, { message?: string } | undefined>
      | undefined;
    return index >= 0 ? list?.[index]?.message : undefined;
  };

  const onSubmit = form.handleSubmit(async (v) => {
    const reason = v.support_unavailable_reason?.trim();
    const body: ReleaseDeploymentRequest = {
      shift_id: v.shift_id,
      section_id: v.section_id,
      primary_equipment_id: v.primary_equipment_id,
      operator_id: v.operator_id,
      support_equipment_ids: v.support_equipment_ids,
      ...(reason ? { support_unavailable_reason: reason } : {}),
      planned_start_at: harareLocalToIso(v.planned_start_at),
      planned_finish_at: harareLocalToIso(v.planned_finish_at),
      one_way_distance_km: v.one_way_distance_km,
      planned_working_h: v.planned_working_h,
      planned_idle_h: v.planned_idle_h,
      fuel_at_release_l: v.fuel_at_release_l,
      fuel_check_method: v.fuel_check_method,
      departure_alert_after_min: v.departure_alert_after_min,
      low_fuel_warning_margin_l: v.low_fuel_warning_margin_l,
      work_area_id: v.work_area_id,
      expected_output_t: v.expected_output_t,
    };
    setSubmittedSupport(body.support_equipment_ids);
    const created = await action.run(body, (key) =>
      mutation.mutateAsync({ body, idempotencyKey: key }),
    );
    if (created) {
      toast.success(`${created.primary_equipment.code} released`);
      navigate(`/deployments/${created.id}`, { replace: true });
    }
  });

  const n = (name: keyof ReleaseForm) =>
    form.register(name, { valueAsNumber: true });
  const err = (name: keyof ReleaseForm) =>
    errors[name]?.message as string | undefined;

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-label="Release a machine"
      className="grid gap-6 lg:grid-cols-main-side lg:items-start"
    >
      <div className="flex flex-col gap-6 lg:col-start-1">
        {action.failure ? (
          <div ref={summaryRef} tabIndex={-1} className="outline-none">
            <Alert variant="destructive" role="alert">
              <TriangleAlertIcon aria-hidden="true" />
              <AlertTitle>Not released</AlertTitle>
              <AlertDescription>{action.failure}</AlertDescription>
            </Alert>
          </div>
        ) : null}

        <FieldSet className="flex flex-col gap-4">
          <FieldLegend className="text-base font-medium">
            Shift and machine
          </FieldLegend>
          <FormRow id="rel-shift" label="Shift" error={err("shift_id")}>
            <NativeSelect
              className="w-full"
              {...fieldAria("rel-shift", err("shift_id"))}
              {...form.register("shift_id")}
            >
              {shifts.map((s) => (
                <NativeSelectOption key={s.id} value={s.id}>
                  {formatHarare(`${s.date}T12:00:00Z`, "weekday-date")}
                  {s.target_t != null ? ` · target ${s.target_t} t` : ""}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormRow>
          <FormRow id="rel-section" label="Section" error={err("section_id")}>
            <NativeSelect
              className="w-full"
              {...fieldAria("rel-section", err("section_id"))}
              {...form.register("section_id")}
            >
              <NativeSelectOption value="">Choose…</NativeSelectOption>
              {mySections(shift).map((id) => (
                <NativeSelectOption key={id} value={id}>
                  {sectionName(id)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormRow>
          <FormRow
            id="rel-primary"
            label="Excavator"
            error={err("primary_equipment_id")}
          >
            <NativeSelect
              className="w-full"
              {...fieldAria("rel-primary", err("primary_equipment_id"))}
              {...form.register("primary_equipment_id", {
                onChange: (event: { target: { value: string } }) => {
                  const machine = equipment.find(
                    (e) => e.id === event.target.value,
                  );
                  form.setValue(
                    "tank_capacity_l",
                    machine?.tank_capacity_l ?? null,
                  );
                },
              })}
            >
              <NativeSelectOption value="">Choose…</NativeSelectOption>
              {excavators.map((e) => (
                <NativeSelectOption key={e.id} value={e.id}>
                  {machineLabel(e)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormRow>
          <FormRow
            id="rel-operator"
            label="Operator"
            error={err("operator_id")}
            hint="Crew of this shift. Absent or on leave cannot be chosen."
          >
            <NativeSelect
              className="w-full"
              {...fieldAria("rel-operator", err("operator_id"), true)}
              {...form.register("operator_id")}
            >
              <NativeSelectOption value="">
                {crew.isPending ? "Loading crew…" : "Choose…"}
              </NativeSelectOption>
              {(crew.data?.items ?? []).map((a) => {
                const away = a.status === "absent" || a.status === "leave";
                const note = a.status ? a.status : "not marked";
                return (
                  <NativeSelectOption
                    key={a.employee.id}
                    value={a.employee.id}
                    disabled={away}
                  >
                    {a.employee.name} · {note}
                  </NativeSelectOption>
                );
              })}
            </NativeSelect>
          </FormRow>
        </FieldSet>

        <FieldSet className="flex flex-col gap-3">
          <FieldLegend className="text-base font-medium">
            Loaders and trucks
          </FieldLegend>
          <Controller
            control={form.control}
            name="support_equipment_ids"
            render={({ field }) => (
              <ul className="flex flex-col gap-2">
                {supportMachines.map((e) => {
                  const checked = field.value.includes(e.id);
                  const message = supportError(e.id);
                  return (
                    <li key={e.id} className="flex flex-col gap-1">
                      <FieldLabel
                        htmlFor={`rel-support-${e.id}`}
                        className={CHOICE_TILE_CLASS}
                      >
                        <Checkbox
                          id={`rel-support-${e.id}`}
                          checked={checked}
                          aria-invalid={message ? true : undefined}
                          aria-describedby={
                            message ? `rel-support-${e.id}-error` : undefined
                          }
                          onCheckedChange={(on) =>
                            field.onChange(
                              on === true
                                ? [...field.value, e.id]
                                : field.value.filter((id) => id !== e.id),
                            )
                          }
                        />
                        <span className="font-mono font-semibold">
                          {e.code}
                        </span>
                        <span className="text-sm text-muted-foreground">
                          {e.category}
                          {e.status === "deployed" ? " · in use" : ""}
                        </span>
                      </FieldLabel>
                      {message ? (
                        <FieldError id={`rel-support-${e.id}-error`}>
                          {message}
                        </FieldError>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          />
          {err("support_equipment_ids") ? (
            <FieldError>{err("support_equipment_ids")}</FieldError>
          ) : null}
          {supportIds.length === 0 ? (
            <FormRow
              id="rel-no-support"
              label="Why no loader or truck? (required)"
              error={err("support_unavailable_reason")}
            >
              <Textarea
                rows={2}
                {...fieldAria(
                  "rel-no-support",
                  err("support_unavailable_reason"),
                )}
                {...form.register("support_unavailable_reason")}
              />
            </FormRow>
          ) : null}
        </FieldSet>

        <FieldSet className="grid gap-4 sm:grid-cols-2">
          <FieldLegend className="text-base font-medium sm:col-span-2">
            Plan
          </FieldLegend>
          <FormRow
            id="rel-area"
            label="Work area"
            error={err("work_area_id")}
            hint={
              !areaId
                ? "Only a work area graded for the day can be chosen for release."
                : areaGrading
                  ? `Graded ${ORE_GRADE_LABEL_TEXT[areaGrading.label].toLowerCase()}: ${areaGrading.grade_g_per_t} g/t (${areaGrading.geologist_name}).`
                  : "Not graded for this day: enter the geologist's grading under Production plan first."
            }
          >
            <NativeSelect
              className="w-full"
              {...fieldAria("rel-area", err("work_area_id"))}
              {...form.register("work_area_id")}
            >
              <NativeSelectOption value="">Choose…</NativeSelectOption>
              {workAreas.map((g) => {
                const graded = gradingOf(g.id);
                return (
                  <NativeSelectOption key={g.id} value={g.id}>
                    {g.name} — {graded ? `${ORE_GRADE_LABEL_TEXT[graded.label]}, ${graded.grade_g_per_t} g/t` : "not graded"}
                  </NativeSelectOption>
                );
              })}
            </NativeSelect>
          </FormRow>
          <FormRow
            id="rel-expected"
            label="Expected output (t)"
            error={err("expected_output_t")}
            hint="Your own expectation for this machine. The calculated estimate is shown separately."
          >
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              {...fieldAria("rel-expected", err("expected_output_t"), true)}
              {...n("expected_output_t")}
            />
          </FormRow>
          <FormRow
            id="rel-start"
            label="Planned start"
            error={err("planned_start_at")}
            hint="Africa/Harare time"
          >
            <Input
              type="datetime-local"
              {...fieldAria("rel-start", err("planned_start_at"), true)}
              {...form.register("planned_start_at")}
            />
          </FormRow>
          <FormRow
            id="rel-finish"
            label="Planned finish"
            error={err("planned_finish_at")}
            hint="Africa/Harare time"
          >
            <Input
              type="datetime-local"
              {...fieldAria("rel-finish", err("planned_finish_at"), true)}
              {...form.register("planned_finish_at")}
            />
          </FormRow>
          <FormRow
            id="rel-km"
            label="One-way distance (km)"
            error={err("one_way_distance_km")}
          >
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              {...fieldAria("rel-km", err("one_way_distance_km"))}
              {...n("one_way_distance_km")}
            />
          </FormRow>
          <FormRow
            id="rel-working"
            label="Planned working time (h)"
            hint="Planned finish − planned start"
          >
            <h1 className="text-xl font-bold">{workingH}</h1>
            {/* <Input
              readOnly
              {...fieldAria("rel-working", undefined, true)}
              value={
                workingH === null
                  ? "Set a finish after the start"
                  : `${workingH} h`
              }
            /> */}
          </FormRow>
          <FormRow
            id="rel-idle"
            label="Planned idle time (h)"
            error={err("planned_idle_h")}
            hint={`Defaults to ${IDLE_DEFAULT_H}h unless changed`}
          >
            <Controller
              control={form.control}
              name="planned_idle_h"
              render={({ field }) => (
                <div className="flex min-h-11 items-center gap-4">
                  <Slider
                    min={0}
                    max={IDLE_MAX_H}
                    step={0.25}
                    value={[field.value]}
                    onValueChange={([v]) => field.onChange(v ?? IDLE_DEFAULT_H)}
                    onBlur={field.onBlur}
                    thumbProps={{
                      ...fieldAria("rel-idle", err("planned_idle_h"), true),
                      "aria-label": "Planned idle time (h)",
                      "aria-valuetext": `${field.value} hours`,
                    }}
                  />
                  <output
                    htmlFor="rel-idle"
                    className="w-14 shrink-0 text-right font-mono font-semibold tabular-nums"
                  >
                    {field.value} h
                  </output>
                </div>
              )}
            />
          </FormRow>
        </FieldSet>

        <FieldSet className="grid gap-4 sm:grid-cols-2">
          <FieldLegend className="text-base font-medium sm:col-span-2">
            Fuel and alerts
          </FieldLegend>
          <FormRow
            id="rel-fuel"
            label="Fuel at release (L)"
            error={err("fuel_at_release_l")}
            hint={tank ? `Tank holds ${tank} L` : undefined}
          >
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              {...fieldAria("rel-fuel", err("fuel_at_release_l"), true)}
              {...n("fuel_at_release_l")}
            />
          </FormRow>
          <FormRow
            id="rel-check"
            label="Fuel checked by"
            error={err("fuel_check_method")}
          >
            <NativeSelect
              className="w-full"
              {...fieldAria("rel-check", err("fuel_check_method"))}
              {...form.register("fuel_check_method")}
            >
              {FUEL_CHECK_METHODS.map((m) => (
                <NativeSelectOption key={m} value={m}>
                  {m}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FormRow>
          <FormRow
            id="rel-alert"
            label="Departure alert after (min)"
            error={err("departure_alert_after_min")}
            hint="Alert if not departed this long after release"
          >
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              {...fieldAria(
                "rel-alert",
                err("departure_alert_after_min"),
                true,
              )}
              {...n("departure_alert_after_min")}
            />
          </FormRow>
          <FormRow
            id="rel-margin"
            label="Low-fuel warning margin (L)"
            error={err("low_fuel_warning_margin_l")}
            hint="Warn this much before the threshold"
          >
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              {...fieldAria(
                "rel-margin",
                err("low_fuel_warning_margin_l"),
                true,
              )}
              {...n("low_fuel_warning_margin_l")}
            />
          </FormRow>
        </FieldSet>
      </div>

      {/* Phones: after the fields and before the button, so the preview is seen before releasing. */}
      <div className="lg:sticky lg:top-28 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <ReleasePreviewCard
          profile={profile}
          inputs={{
            one_way_distance_km: km,
            planned_working_h: workingH ?? Number.NaN,
            planned_idle_h: idleH,
            fuel_at_release_l: fuel,
          }}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3 lg:col-start-1">
        <NeedsConnectionButton type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
              Releasing…
            </>
          ) : (
            "Release machine"
          )}
        </NeedsConnectionButton>
        {action.state === "failed" ? (
          <SaveStateIndicator state="failed" onRetry={() => void onSubmit()} />
        ) : null}
      </div>
    </form>
  );
}

export function ReleasePage() {
  const today = harareToday();
  const shifts = useShifts({ from: today });
  const equipment = useEquipmentList({ limit: 200 });
  const { shift: todayShift } = useTodayShift();
  const failed = shifts.error ?? equipment.error;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Release a machine"
        description="Book an excavator, its operator and support machines for a shift."
      />
      {shifts.isPending || equipment.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : failed ? (
        <ErrorState
          title={problemMessage(failed).title}
          message={problemMessage(failed).detail}
        />
      ) : (shifts.data?.items.length ?? 0) === 0 ? (
        <EmptyState
          icon={CalendarXIcon}
          title="No shift to release into"
          description="Plan the shift first (Shift › Board › Plan a shift)."
        />
      ) : (
        <ReleaseFormView
          shifts={shifts.data?.items ?? []}
          equipment={equipment.data?.items ?? []}
          defaultShiftId={todayShift?.id ?? shifts.data?.items.at(-1)?.id ?? ""}
        />
      )}
    </div>
  );
}
