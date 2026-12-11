import { zodResolver } from "@hookform/resolvers/zod";
import {
  problemMessage,
  useActionSubmit,
  useCleanProductionList,
  useCleanProductionTimeMutation,
  useCreateCleanProductionMutation,
  useExplainCleanProductionMutation,
  useHandOverCleanProductionMutation,
  useRecordCleanWeighingMutation,
  useUsers,
  useVerifyCleanWeighingMutation,
  useWashPlantRuns,
} from "@mine360/api-client";
import { useMe, usePermission } from "@mine360/auth";
import { formatHarare, formatQty, harareLocalToIso, harareNowLocal, harareToday } from "@mine360/domain";
import {
  CleanExplanationForm,
  CleanHandoverForm,
  CleanProductionForm,
  CleanTimeForm,
  CleanWeighingForm,
  type CleanProductionRecord,
  type CleanWeighing,
  type CleanWeighingKind,
} from "@mine360/schemas";
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  ErrorState,
  EstimateFigure,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  Textarea,
  toast,
} from "@mine360/ui";
import { CircleCheckIcon, CircleDashedIcon, GemIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { DayPicker } from "../../shared/components/day-picker";
import { useDayParam } from "../../shared/hooks/use-day-param";
import { addDays } from "../../shared/lib/dates";

const STATUS: Record<CleanProductionRecord["status"], { label: string; variant: "outline" | "info" | "warning" | "success" }> = {
  planned: { label: "Planned", variant: "outline" },
  in_progress: { label: "In progress", variant: "info" },
  finished: { label: "Finished — not handed over", variant: "warning" },
  handed_over: { label: "Handed over", variant: "success" },
};

/** Concentrate is never gold: each weighing keeps its own name and unit. */
const KIND_LABELS: Record<CleanWeighingKind, string> = {
  concentrate: "Concentrate (not gold)",
  gold_recovered: "Gold recovered",
  cleaned_gold: "Cleaned gold",
};

function Buttons({ children, state, failure, onRetry, onCancel }: { children: ReactNode; state: string; failure: string | null; onRetry: () => void; onCancel: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {children}
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <SaveStateIndicator state={state === "saved" ? "idle" : (state as "idle")} error={failure} onRetry={onRetry} />
    </div>
  );
}

function PlanForm({ date, onDone }: { date: string; onDone: () => void }) {
  const runs = useWashPlantRuns({ from: addDays(date, -6), to: date, limit: 50 }).data?.items ?? [];
  const people = (useUsers({ limit: 200 }).data?.items ?? []).filter((u) => u.active && u.role !== "employee" && u.role !== "guard");
  const form = useForm<CleanProductionForm>({
    resolver: zodResolver(CleanProductionForm),
    defaultValues: { planned_date: date, planned_start: `${date}T18:30`, run_ids: [], people_ids: [], source_material: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateCleanProductionMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["planned_date", "run_ids", "people_ids", "source_material"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      planned_date: v.planned_date,
      planned_start_at: harareLocalToIso(v.planned_start),
      run_ids: v.run_ids,
      people_ids: v.people_ids,
      ...(v.source_material?.trim() ? { source_material: v.source_material.trim() } : {}),
    };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
    if (saved) {
      toast.success("Gold recovery planned");
      onDone();
    }
  });
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Plan a gold recovery and cleaning" className={panelClass("card", "flex flex-col gap-4")}>
      <p className="text-sm">Saving creates the plan only. Times, weights and the handover are recorded as they happen.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormRow id="cp-date" label="Date" error={errors.planned_date?.message}>
          <Input type="date" {...fieldAria("cp-date", errors.planned_date?.message, true)} {...form.register("planned_date")} />
        </FormRow>
        <FormRow id="cp-start" label="Planned start" error={errors.planned_start?.message}>
          <Input type="datetime-local" {...fieldAria("cp-start", errors.planned_start?.message, true)} {...form.register("planned_start")} />
        </FormRow>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold">Wash plant runs it comes from</legend>
        <Controller
          control={form.control}
          name="run_ids"
          render={({ field }) => (
            <>
              {runs.length === 0 ? <p className="text-sm">No wash plant run in the week to {date}.</p> : null}
              {runs.map((r) => (
                <label key={r.id} className="flex min-h-11 items-center gap-2 text-sm">
                  <Checkbox checked={field.value.includes(r.id)} onCheckedChange={(on) => field.onChange(toggle(field.value, r.id, on === true))} />
                  {r.date} · {r.source_pile.name} · {r.tonnes_fed === null ? "fed not measured" : `${formatQty(r.tonnes_fed, "t")} fed`}
                </label>
              ))}
            </>
          )}
        />
        {errors.run_ids?.message ? <p className="text-sm text-destructive">{errors.run_ids.message}</p> : null}
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold">Who will do it</legend>
        <Controller
          control={form.control}
          name="people_ids"
          render={({ field }) => (
            <div className="grid gap-1 sm:grid-cols-2">
              {people.map((p) => (
                <label key={p.id} className="flex min-h-11 items-center gap-2 text-sm">
                  <Checkbox checked={field.value.includes(p.id)} onCheckedChange={(on) => field.onChange(toggle(field.value, p.id, on === true))} />
                  {p.name}
                </label>
              ))}
            </div>
          )}
        />
        {errors.people_ids?.message ? <p className="text-sm text-destructive">{errors.people_ids.message}</p> : null}
      </fieldset>
      <FormRow id="cp-material" label="Source material (optional)" error={errors.source_material?.message}>
        <Input autoComplete="off" {...fieldAria("cp-material", errors.source_material?.message)} {...form.register("source_material")} />
      </FormRow>
      <Buttons state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone}>
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Save the plan
        </NeedsConnectionButton>
      </Buttons>
    </form>
  );
}

function TimeForm({ record, step, onDone }: { record: CleanProductionRecord; step: "start" | "finish"; onDone: () => void }) {
  const form = useForm<CleanTimeForm>({ resolver: zodResolver(CleanTimeForm), defaultValues: { occurred_at: harareNowLocal(), interruptions: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCleanProductionTimeMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["occurred_at", "interruptions"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { occurred_at: harareLocalToIso(v.occurred_at), ...(step === "finish" && v.interruptions?.trim() ? { interruptions: v.interruptions.trim() } : {}) };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ id: record.id, step, body, idempotencyKey }));
    if (saved) onDone();
  });
  const id = `cp-${step}-${record.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label={step === "start" ? "Record the start" : "Record the finish"} className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <FormRow id={id} label={step === "start" ? "Started at" : "Finished at"} error={errors.occurred_at?.message}>
        <Input type="datetime-local" {...fieldAria(id, errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
      </FormRow>
      {step === "finish" ? (
        <FormRow id={`${id}-int`} label="Interruptions (optional)" error={errors.interruptions?.message}>
          <Textarea rows={2} {...fieldAria(`${id}-int`, errors.interruptions?.message)} {...form.register("interruptions")} />
        </FormRow>
      ) : null}
      <Buttons state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone}>
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {step === "start" ? "Record the start" : "Record the finish"}
        </NeedsConnectionButton>
      </Buttons>
    </form>
  );
}

function WeighForm({ record, onDone }: { record: CleanProductionRecord; onDone: () => void }) {
  const form = useForm<CleanWeighingForm>({ resolver: zodResolver(CleanWeighingForm), defaultValues: { kind: "concentrate", quantity: "", method: "", place: "", evidence: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useRecordCleanWeighingMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["kind", "quantity", "method", "place", "evidence"] });
  const kind = useWatch({ control: form.control, name: "kind" });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      kind: v.kind,
      quantity: Number(v.quantity),
      method: v.method.trim(),
      ...(v.place?.trim() ? { place: v.place.trim() } : {}),
      ...(v.evidence?.trim() ? { evidence: v.evidence.trim() } : {}),
    };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ id: record.id, body, idempotencyKey }));
    if (saved) {
      toast.success(`${KIND_LABELS[v.kind]} recorded: a different person verifies it`);
      onDone();
    }
  });
  const id = `cw-${record.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Record a weighing" className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormRow id={`${id}-kind`} label="What was weighed" error={errors.kind?.message}>
          <NativeSelect className="w-full" {...fieldAria(`${id}-kind`, errors.kind?.message, true)} {...form.register("kind")}>
            {(Object.keys(KIND_LABELS) as CleanWeighingKind[]).map((k) => (
              <NativeSelectOption key={k} value={k}>
                {KIND_LABELS[k]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id={`${id}-qty`} label={kind === "concentrate" ? "Weight (kg)" : "Weight (g)"} error={errors.quantity?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria(`${id}-qty`, errors.quantity?.message, true)} {...form.register("quantity")} />
        </FormRow>
        <FormRow id={`${id}-method`} label="Scale or method" error={errors.method?.message}>
          <Input autoComplete="off" {...fieldAria(`${id}-method`, errors.method?.message, true)} {...form.register("method")} />
        </FormRow>
        <FormRow id={`${id}-place`} label={kind === "concentrate" ? "Where it was weighed" : "Where it was weighed (optional)"} error={errors.place?.message}>
          <Input autoComplete="off" {...fieldAria(`${id}-place`, errors.place?.message, kind === "concentrate")} {...form.register("place")} />
        </FormRow>
      </div>
      <FormRow id={`${id}-ev`} label="Evidence (optional): scale slip, photo reference" error={errors.evidence?.message}>
        <Input autoComplete="off" {...fieldAria(`${id}-ev`, errors.evidence?.message)} {...form.register("evidence")} />
      </FormRow>
      <Buttons state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone}>
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Record the weighing
        </NeedsConnectionButton>
      </Buttons>
    </form>
  );
}

function ExplainForm({ record, onDone }: { record: CleanProductionRecord; onDone: () => void }) {
  const form = useForm<CleanExplanationForm>({ resolver: zodResolver(CleanExplanationForm), defaultValues: { explanation: record.explanation ?? "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useExplainCleanProductionMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["explanation"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const saved = await action.run(v, (idempotencyKey) => mutation.mutateAsync({ id: record.id, body: { explanation: v.explanation.trim() }, idempotencyKey }));
    if (saved) onDone();
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Explain the difference" className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <FormRow id={`cx-${record.id}`} label="Why the figures differ" error={errors.explanation?.message}>
        <Textarea rows={3} {...fieldAria(`cx-${record.id}`, errors.explanation?.message, true)} {...form.register("explanation")} />
      </FormRow>
      <Buttons state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone}>
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Save the explanation
        </NeedsConnectionButton>
      </Buttons>
    </form>
  );
}

function HandoverForm({ record, onDone }: { record: CleanProductionRecord; onDone: () => void }) {
  const me = useMe();
  const people = (useUsers({ limit: 200 }).data?.items ?? []).filter((u) => u.active && u.id !== me?.id && u.role !== "guard" && u.role !== "employee");
  const form = useForm<CleanHandoverForm>({ resolver: zodResolver(CleanHandoverForm), defaultValues: { received_by_id: "", destination: "", occurred_at: harareNowLocal() } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useHandOverCleanProductionMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["received_by_id", "destination", "occurred_at"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = { received_by_id: v.received_by_id, destination: v.destination.trim(), occurred_at: harareLocalToIso(v.occurred_at) };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ id: record.id, body, idempotencyKey }));
    if (saved) {
      toast.success("Handover recorded");
      onDone();
    }
  });
  const id = `ch-${record.id}`;
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Hand over the gold" className={panelClass("well", "flex flex-col gap-3 p-3")}>
      <p className="text-sm">You release it; a different person receives it.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormRow id={`${id}-to`} label="Received by" error={errors.received_by_id?.message}>
          <NativeSelect className="w-full" {...fieldAria(`${id}-to`, errors.received_by_id?.message, true)} {...form.register("received_by_id")}>
            <NativeSelectOption value="">Choose…</NativeSelectOption>
            {people.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id={`${id}-dest`} label="Destination" error={errors.destination?.message}>
          <Input autoComplete="off" {...fieldAria(`${id}-dest`, errors.destination?.message, true)} {...form.register("destination")} />
        </FormRow>
        <FormRow id={`${id}-at`} label="Handed over at" error={errors.occurred_at?.message}>
          <Input type="datetime-local" {...fieldAria(`${id}-at`, errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
        </FormRow>
      </div>
      <Buttons state={action.state} failure={action.failure} onRetry={() => void onSubmit()} onCancel={onDone}>
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Record the handover
        </NeedsConnectionButton>
      </Buttons>
    </form>
  );
}

function Weighing({ record, w, canRecord }: { record: CleanProductionRecord; w: CleanWeighing; canRecord: boolean }) {
  const me = useMe();
  const mutation = useVerifyCleanWeighingMutation();
  const action = useActionSubmit({ setError: () => undefined, fields: [] });
  const verify = async () => {
    const saved = await action.run({ w: w.id }, (idempotencyKey) => mutation.mutateAsync({ id: record.id, weighingId: w.id, idempotencyKey }));
    if (saved) toast.success("Verified");
  };
  return (
    <li className="flex flex-col gap-1 border-l-2 pl-3 text-sm" data-kind={w.kind}>
      <span>
        <span className="font-semibold">{KIND_LABELS[w.kind]}:</span> {formatQty(w.quantity, w.unit)} (measured) · {w.method}
        {w.place ? ` at ${w.place}` : ""}
        {w.evidence ? ` · ${w.evidence}` : ""}
      </span>
      <span className="text-muted-foreground">
        Weighed by {w.weighed_by_name}, {formatHarare(w.weighed_at)}
      </span>
      {w.verified_by_name && w.verified_at ? (
        <span className="flex items-center gap-1">
          <CircleCheckIcon aria-hidden="true" className="size-4" />
          Verified by {w.verified_by_name}, {formatHarare(w.verified_at)}
        </span>
      ) : (
        <span className="flex flex-wrap items-center gap-2">
          <CircleDashedIcon aria-hidden="true" className="size-4" />
          Not verified yet.
          {canRecord && record.status !== "handed_over" ? (
            me?.name === w.weighed_by_name ? (
              <span className="text-muted-foreground">You weighed it: a different person verifies.</span>
            ) : (
              <NeedsConnectionButton size="sm" onClick={() => void verify()}>
                Verify
              </NeedsConnectionButton>
            )
          ) : null}
          <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void verify()} />
        </span>
      )}
    </li>
  );
}

type Open = null | "start" | "finish" | "weigh" | "explain" | "handover";

/** ADD-70: one recovery and cleaning, step by step. No purity, sale value or smelting. */
function RecordCard({ record }: { record: CleanProductionRecord }) {
  const canRecord = usePermission("production.record");
  const [open, setOpen] = useState<Open>(null);
  const status = STATUS[record.status];
  const done = () => setOpen(null);
  const verifiedGold = (kind: CleanWeighingKind) => record.weighings.filter((w) => w.kind === kind).at(-1)?.verified_at;
  const canHandOver = record.status === "finished" && !!verifiedGold("gold_recovered") && !!verifiedGold("cleaned_gold") && (record.differences.length === 0 || !!record.explanation);
  return (
    <li className={panelClass("card", "flex flex-col gap-3")} data-record={record.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <GemIcon aria-hidden="true" className="size-5" />
          {record.planned_date} · planned {formatHarare(record.planned_start_at, "time")}
        </h2>
        <Badge variant={status.variant} data-status={record.status}>
          <span>{status.label}</span>
        </Badge>
      </div>
      <dl className="grid gap-1 text-sm">
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">People:</dt>
          <dd>{record.people.map((p) => p.name).join(", ")}</dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">From runs:</dt>
          <dd>
            {record.runs.map((r) => `${r.date} ${r.pile.name} (${r.tonnes_fed === null ? "fed not measured" : formatQty(r.tonnes_fed, "t")}; run log gold ${r.gold_g === null ? "not recorded" : formatQty(r.gold_g, "g")})`).join(" · ")}
          </dd>
        </div>
        {record.source_material ? (
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">Material:</dt>
            <dd>{record.source_material}</dd>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">Times:</dt>
          <dd>
            Started {record.started_at ? formatHarare(record.started_at) : "—"} · Finished {record.finished_at ? formatHarare(record.finished_at) : "—"}
            {record.interruptions ? ` · Interruptions: ${record.interruptions}` : ""}
          </dd>
        </div>
      </dl>
      <div className="max-w-sm">
        <EstimateFigure label="Gold expected" value={record.expected_gold_g} />
      </div>
      {record.weighings.length > 0 ? (
        <ul aria-label="Weighings" className="flex flex-col gap-2">
          {record.weighings.map((w) => (
            <Weighing key={w.id} record={record} w={w} canRecord={canRecord} />
          ))}
        </ul>
      ) : (
        <p className="text-sm">Nothing weighed yet.</p>
      )}
      {record.differences.length > 0 ? (
        <div role="alert" className="flex flex-col gap-1 border-l-4 border-warning pl-3 text-sm">
          {record.differences.map((d) => (
            <p key={d.message} className="flex items-start gap-1">
              <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {d.message}
            </p>
          ))}
          <p>{record.explanation ? `Explanation: ${record.explanation}` : "Needs an explanation before the handover."}</p>
        </div>
      ) : null}
      {record.handover ? (
        <p className="text-sm">
          Handed over by {record.handover.released_by_name} to {record.handover.received_by.name}, {formatHarare(record.handover.handed_at)} → {record.handover.destination}
        </p>
      ) : null}
      {canRecord && record.status !== "handed_over" ? (
        open === "start" || open === "finish" ? (
          <TimeForm record={record} step={open} onDone={done} />
        ) : open === "weigh" ? (
          <WeighForm record={record} onDone={done} />
        ) : open === "explain" ? (
          <ExplainForm record={record} onDone={done} />
        ) : open === "handover" ? (
          <HandoverForm record={record} onDone={done} />
        ) : (
          <div className="flex flex-wrap gap-2">
            {record.status === "planned" ? <Button onClick={() => setOpen("start")}>Record the start</Button> : null}
            {record.status === "in_progress" ? <Button onClick={() => setOpen("finish")}>Record the finish</Button> : null}
            {record.status === "in_progress" || record.status === "finished" ? (
              <Button variant="outline" onClick={() => setOpen("weigh")}>
                Record a weighing
              </Button>
            ) : null}
            {record.differences.length > 0 ? (
              <Button variant="outline" onClick={() => setOpen("explain")}>
                {record.explanation ? "Change the explanation" : "Explain the difference"}
              </Button>
            ) : null}
            {record.status === "finished" ? (
              <Button disabled={!canHandOver} onClick={() => setOpen("handover")}>
                Hand over
              </Button>
            ) : null}
          </div>
        )
      ) : null}
      {record.status === "finished" && !canHandOver ? <p className="text-xs text-muted-foreground">The handover needs gold recovered and cleaned gold weighed and verified, and any difference explained.</p> : null}
    </li>
  );
}

/**
 * Today's Work › Clean production (ADD-70): gold recovery and cleaning linked to the wash plant runs.
 * Concentrate, gold recovered and cleaned gold are separate measurements, each verified by a
 * different person; expected gold is an estimate beside them (INV-11).
 */
export function CleanProductionPage() {
  const [date, setDate] = useDayParam();
  const canRecord = usePermission("production.record");
  const [planning, setPlanning] = useState(false);
  const list = useCleanProductionList({ from: addDays(date, -6), to: date, limit: 50 });
  const items = list.data?.items ?? [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Clean production"
        actions={<DayPicker date={date} onChange={setDate} />}
      />
      {canRecord && date <= harareToday() ? (
        planning ? (
          <PlanForm date={date} onDone={() => setPlanning(false)} />
        ) : (
          <Button type="button" className="self-start" onClick={() => setPlanning(true)}>
            <PlusIcon aria-hidden="true" />
            Plan a recovery for {date}
          </Button>
        )
      ) : null}
      {list.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading clean production" />
      ) : list.error ? (
        <ErrorState title={problemMessage(list.error).title} message={problemMessage(list.error).detail} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={GemIcon} title="No gold recovery recorded this week" />
      ) : (
        <ul className="flex flex-col gap-4">
          {items.map((r) => (
            <RecordCard key={r.id} record={r} />
          ))}
        </ul>
      )}
    </div>
  );
}
