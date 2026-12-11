import { zodResolver } from "@hookform/resolvers/zod";
import {
  problemMessage,
  useActionSubmit,
  useSetWashPlantTargetMutation,
  useStockpiles,
  useUpdateWashPlantSettingsMutation,
  useWashPlantDay,
  useWashPlantLimits,
  useWashPlantSettings,
} from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { formatHarare, formatQty, ORE_GRADE_LABEL_TEXT } from "@mine360/domain";
import {
  WashPlantSettingsForm,
  WashPlantTargetForm,
  type SetWashPlantTargetRequest,
  type WashPlantLimitFactor,
  type WashPlantLimits,
  type WashPlantSettings,
  type WashPlantShiftRow,
} from "@mine360/schemas";
import {
  Badge,
  Button,
  ErrorState,
  EstimateFigure,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  Textarea,
  toast,
} from "@mine360/ui";
import { CircleDashedIcon, GaugeIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";

const LIMIT_LABELS: Record<WashPlantLimitFactor, string> = {
  stockpile: "Suitable ore in the stockpile",
  throughput: "Plant throughput",
  loading_capacity: "Loading and feeding capacity",
};

const text = (n: number | null) => (n === null ? "" : String(n));
const orNull = (v: string) => (v.trim() === "" ? null : Number(v));

function NotConfigured() {
  return (
    <span className="inline-flex items-center gap-1 font-semibold">
      <CircleDashedIcon aria-hidden="true" className="size-4" />
      Not configured
    </span>
  );
}

function SettingsForm({ settings, onDone }: { settings: WashPlantSettings; onDone: () => void }) {
  const form = useForm<WashPlantSettingsForm>({
    resolver: zodResolver(WashPlantSettingsForm),
    defaultValues: {
      throughput_tph: text(settings.throughput_tph),
      loading_capacity_tph: text(settings.loading_capacity_tph),
      planned_stoppage_h: text(settings.planned_stoppage_h),
      recovery_pct: text(settings.recovery_pct),
    },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useUpdateWashPlantSettingsMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["throughput_tph", "loading_capacity_tph", "planned_stoppage_h", "recovery_pct"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      throughput_tph: orNull(v.throughput_tph),
      loading_capacity_tph: orNull(v.loading_capacity_tph),
      planned_stoppage_h: orNull(v.planned_stoppage_h),
      recovery_pct: orNull(v.recovery_pct),
      version: settings.version,
    };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
    if (saved) {
      toast.success("Wash plant figures saved");
      onDone();
    }
  });
  const field = (name: keyof WashPlantSettingsForm, label: string) => (
    <FormRow id={`wps-${name}`} label={label} error={errors[name]?.message}>
      <Input inputMode="decimal" autoComplete="off" {...fieldAria(`wps-${name}`, errors[name]?.message)} {...form.register(name)} />
    </FormRow>
  );
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Wash plant figures" className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">Leave a box empty when the figure is not known: it shows as "Not configured", never as 0.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {field("throughput_tph", "Sustained plant throughput (t/h)")}
        {field("loading_capacity_tph", "Loading and feeding capacity (t/h)")}
        {field("planned_stoppage_h", "Planned breaks and stoppages per shift (h)")}
        {field("recovery_pct", "Gold recovery assumption (%)")}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Save the figures
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

/** ADD-69: the plant's configured figures, beside what the runs show. Null is "Not configured". */
export function PlantSettingsPanel({ limits }: { limits?: WashPlantLimits | undefined }) {
  const settings = useWashPlantSettings();
  const canEdit = usePermission("shift.target");
  const [editing, setEditing] = useState(false);
  if (settings.isPending) return <Skeleton className="h-32 w-full" aria-label="Loading the wash plant figures" />;
  if (settings.error) return <ErrorState message={problemMessage(settings.error).detail} onRetry={() => void settings.refetch()} />;
  const s = settings.data;
  const row = (label: string, value: number | null, unit: string, observed?: { value: number | null; runs: number }) => (
    <div className="flex flex-col gap-0.5 border-b py-2 last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex flex-wrap items-center gap-x-3">
        {value === null ? <NotConfigured /> : <span className="font-semibold tabular-nums">{formatQty(value, unit)}</span>}
        {observed ? (
          <span className="text-sm">
            Observed: {observed.value === null ? "not enough runs" : `${formatQty(observed.value, unit)} over ${observed.runs} runs`}
          </span>
        ) : null}
      </dd>
    </div>
  );
  return (
    <section aria-label="Wash plant figures" className={panelClass("card", "flex flex-col gap-3")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <GaugeIcon aria-hidden="true" className="size-5" />
          Plant figures
        </h2>
        {s.updated_by_name ? (
          <span className="text-sm text-muted-foreground">
            Confirmed by {s.updated_by_name}
            {s.updated_at ? `, ${formatHarare(s.updated_at)}` : ""}
          </span>
        ) : (
          <Badge variant="warning">
            <TriangleAlertIcon aria-hidden="true" />
            <span>Starting defaults: not confirmed yet</span>
          </Badge>
        )}
      </div>
      {editing ? (
        <SettingsForm settings={s} onDone={() => setEditing(false)} />
      ) : (
        <>
          <dl className="grid text-sm sm:grid-cols-2 sm:gap-x-6">
            {row("Sustained throughput", s.throughput_tph, "t/h", limits?.observed_tph)}
            {row("Loading and feeding capacity", s.loading_capacity_tph, "t/h")}
            {row("Planned breaks and stoppages per shift", s.planned_stoppage_h, "h")}
            {row("Gold recovery (assumption)", s.recovery_pct, "%", limits?.observed_recovery_pct)}
          </dl>
          {canEdit ? (
            <Button type="button" variant="outline" className="self-start" onClick={() => setEditing(true)}>
              Confirm or correct the figures
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}

/** The four limits for one shift and pile, and the one that binds. */
export function LimitsPanel({ limits }: { limits: WashPlantLimits }) {
  return (
    <section aria-label="Limits for this shift" className={panelClass("well", "flex flex-col gap-2 p-3 text-sm")}>
      <p>
        Operating time: <span className="font-semibold">{formatQty(limits.operating_h, "h")}</span> of a {formatQty(limits.shift_h, "h")} shift
        {limits.planned_stoppage_h === null ? " (breaks and stoppages not configured)" : ` less ${formatQty(limits.planned_stoppage_h, "h")} of breaks and stoppages`}.
      </p>
      <ul className="flex flex-col gap-1">
        {limits.limits.map((l) => (
          <li key={l.factor} data-factor={l.factor} className="flex flex-wrap items-center gap-x-2">
            <span className="font-semibold">{LIMIT_LABELS[l.factor]}:</span>
            {l.max_t === null ? <NotConfigured /> : <span className="tabular-nums">{formatQty(l.max_t, "t")}</span>}
            <span className="text-muted-foreground">({l.basis})</span>
            {limits.limiting_factor === l.factor ? (
              <Badge variant="warning">
                <TriangleAlertIcon aria-hidden="true" />
                <span>Limiting factor</span>
              </Badge>
            ) : null}
          </li>
        ))}
      </ul>
      {limits.stockpile_available_t.assumptions.length > 0 ? <p className="text-xs text-muted-foreground">Stockpile: {limits.stockpile_available_t.assumptions.join(" · ")}</p> : null}
      <p className="text-xs text-muted-foreground">Grade: {limits.grade_basis}. Camera scoop counts are an estimated feed, never proof of processed tonnes.</p>
    </section>
  );
}

function TargetForm({ row, onDone }: { row: WashPlantShiftRow; onDone: () => void }) {
  const piles = (useStockpiles({ limit: 100 }).data?.items ?? []).filter((p) => p.active);
  const form = useForm<WashPlantTargetForm>({
    resolver: zodResolver(WashPlantTargetForm),
    defaultValues: {
      pile_id: row.target?.pile.id ?? "",
      planned_feed_t: row.target ? String(row.target.planned_feed_t) : "",
      planned_processed_t: row.target ? String(row.target.planned_processed_t) : "",
      note: row.target?.note ?? "",
      max_t: null,
    },
  });
  const pileId = useWatch({ control: form.control, name: "pile_id" }) || piles[0]?.id || "";
  const limits = useWashPlantLimits({ shift_id: row.shift.id, ...(pileId ? { pile_id: pileId } : {}) });
  const { errors, isSubmitting } = form.formState;
  const mutation = useSetWashPlantTargetMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["pile_id", "planned_feed_t", "planned_processed_t", "note"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body: SetWashPlantTargetRequest = {
      pile_id: v.pile_id || pileId,
      planned_feed_t: Number(v.planned_feed_t),
      planned_processed_t: Number(v.planned_processed_t),
      ...(v.note?.trim() ? { note: v.note.trim() } : {}),
    };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ shiftId: row.shift.id, body, idempotencyKey }));
    if (saved) {
      toast.success(`Wash plant target saved for the ${row.shift.kind} shift`);
      onDone();
    }
  });
  const max = limits.data?.max_processable_t ?? null;
  return (
    <form
      noValidate
      onSubmit={(e) => {
        form.setValue("max_t", max);
        if (!form.getValues("pile_id")) form.setValue("pile_id", pileId);
        void onSubmit(e);
      }}
      aria-label={`Wash plant target for the ${row.shift.kind} shift`}
      className={panelClass("card", "flex flex-col gap-3")}
    >
      <FormRow id={`wpt-pile-${row.shift.id}`} label="Source pile" error={errors.pile_id?.message}>
        <NativeSelect className="w-full" {...fieldAria(`wpt-pile-${row.shift.id}`, errors.pile_id?.message, true)} {...form.register("pile_id")} value={pileId}>
          {piles.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>
              {p.name} · {ORE_GRADE_LABEL_TEXT[p.grade]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      {limits.data ? <LimitsPanel limits={limits.data} /> : limits.error ? <ErrorState message={problemMessage(limits.error).detail} /> : <Skeleton className="h-24 w-full" />}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormRow id={`wpt-feed-${row.shift.id}`} label="Planned feed (t)" error={errors.planned_feed_t?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria(`wpt-feed-${row.shift.id}`, errors.planned_feed_t?.message, true)} {...form.register("planned_feed_t")} />
        </FormRow>
        <FormRow id={`wpt-proc-${row.shift.id}`} label="Planned processed (t)" error={errors.planned_processed_t?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria(`wpt-proc-${row.shift.id}`, errors.planned_processed_t?.message, true)} {...form.register("planned_processed_t")} />
        </FormRow>
      </div>
      <FormRow id={`wpt-note-${row.shift.id}`} label={max !== null ? `Note (needed above ${formatQty(max, "t")})` : "Note (optional)"} error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria(`wpt-note-${row.shift.id}`, errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Save the target
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

function ShiftTarget({ row }: { row: WashPlantShiftRow }) {
  const canSet = usePermission("shift.target");
  const [editing, setEditing] = useState(false);
  const t = row.target;
  return (
    <li className="flex flex-col gap-2 border-l-2 pl-3" data-shift={row.shift.id}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold capitalize">{row.shift.kind} shift</span>
        <span className="text-sm text-muted-foreground">
          {formatHarare(row.shift.starts_at, "time")}–{formatHarare(row.shift.ends_at, "time")}
        </span>
      </div>
      {editing ? (
        <TargetForm row={row} onDone={() => setEditing(false)} />
      ) : t ? (
        <div className="flex flex-col gap-1 text-sm">
          <p>
            <span className="font-semibold">{formatQty(t.planned_feed_t, "t")}</span> feed · <span className="font-semibold">{formatQty(t.planned_processed_t, "t")}</span> processed from {t.pile.name}{" "}
            (target)
          </p>
          <p className="text-muted-foreground">
            {t.limiting_factor ? `Limiting factor when set: ${LIMIT_LABELS[t.limiting_factor].toLowerCase()} (${formatQty(t.max_processable_t, "t")})` : "No limit configured when set"} · set by{" "}
            {t.set_by_name}, {formatHarare(t.set_at)}
            {t.note ? ` — "${t.note}"` : ""}
          </p>
          <p>
            Expected gold: {t.expected_gold_g.value === null ? `not known (${t.expected_gold_g.assumptions[0] ?? ""})` : `${formatQty(t.expected_gold_g.value, "g")} (estimate)`}
          </p>
        </div>
      ) : (
        <p className="text-sm font-semibold">No target set for this shift.</p>
      )}
      {canSet && !editing ? (
        <Button type="button" variant="outline" className="self-start" onClick={() => setEditing(true)}>
          {t ? "Change the target" : "Set the target"}
        </Button>
      ) : null}
    </li>
  );
}

/**
 * ADD-69: the Site manager sets a target per shift (planned feed and processed), against the four
 * limits. The day's target is the sum of its shifts; recorded figures stand beside it (INV-11).
 */
export function WashPlantTargets({ date }: { date: string }) {
  const day = useWashPlantDay({ date });
  const firstShift = day.data?.shifts[0];
  const pile = firstShift?.target?.pile.id;
  const limits = useWashPlantLimits({ shift_id: firstShift?.shift.id ?? "", ...(pile ? { pile_id: pile } : {}) }, { enabled: !!firstShift });
  if (day.isPending) return <Skeleton className="h-40 w-full" aria-label="Loading the shift targets" />;
  if (day.error) return <ErrorState message={problemMessage(day.error).detail} onRetry={() => void day.refetch()} />;
  const d = day.data;
  return (
    <div className="flex flex-col gap-4">
      <PlantSettingsPanel limits={limits.data} />
      <section aria-label="Shift targets" className={panelClass("card", "flex flex-col gap-3")}>
        <h2 className="font-semibold">Shift targets for {date}</h2>
        {d.shifts.length === 0 ? (
          <p className="text-sm">No shift is planned for this day: plan a shift first.</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {d.shifts.map((row) => (
              <ShiftTarget key={row.shift.id} row={row} />
            ))}
          </ul>
        )}
        <p className="text-sm">
          Day target (sum of shifts):{" "}
          <span className="font-semibold">{d.target_processed_t === null ? "no target set" : `${formatQty(d.target_feed_t, "t")} feed · ${formatQty(d.target_processed_t, "t")} processed`}</span>
        </p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <EstimateFigure label="Fed (recorded)" value={d.actual_fed_t} />
          <EstimateFigure label="Processed (recorded)" value={d.actual_processed_t} />
          <EstimateFigure label="Gold expected" value={d.expected_gold_g} />
          <EstimateFigure label="Gold recovered (recorded)" value={d.measured_gold_g} />
        </div>
      </section>
    </div>
  );
}
