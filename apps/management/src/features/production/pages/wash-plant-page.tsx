import { zodResolver } from "@hookform/resolvers/zod";
import { problemMessage, useCreateWashPlantRunMutation, useStockpiles, useWashPlantRuns } from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { formatHarare, formatMissing, formatQty, harareToday, ORE_GRADE_LABEL_TEXT } from "@mine360/domain";
import { WashPlantRunForm, type CreateWashPlantRunRequest, type WashPlantRun } from "@mine360/schemas";
import {
  Button,
  EmptyState,
  ErrorState,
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
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from "@mine360/ui";
import { FactoryIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { DayPicker } from "../../shared/components/day-picker";
import { useActionSubmit } from "../../shared/hooks/use-action-submit";
import { useDayParam } from "../../shared/hooks/use-day-param";
import { addDays } from "../../shared/lib/dates";
import { GradeBadge } from "../components/ore-grading";
import { WashPlantTargets } from "../components/wash-plant-targets";

const MISSING_FIELDS = ["tonnes_fed", "hours_run", "gold_g"] as const;

/** A value, or "Not measured — reason" (INV-10): never 0 in place of a missing figure. */
function Value({ run, value, unit }: { run: WashPlantRun; value: number | null; unit: string }) {
  if (value !== null) return <span className="tabular-nums">{formatQty(value, unit)}</span>;
  return <span className="font-semibold">{formatMissing(run.missing_reason)}</span>;
}

function RunForm({ date, onDone }: { date: string; onDone: () => void }) {
  const piles = (useStockpiles({ limit: 100 }).data?.items ?? []).filter((p) => p.active);
  const form = useForm<WashPlantRunForm>({
    resolver: zodResolver(WashPlantRunForm),
    defaultValues: { source_pile_id: piles[0]?.id ?? "", missing_reason: "", note: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateWashPlantRunMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["source_pile_id", ...MISSING_FIELDS, "missing_reason", "note"] });
  const num = (name: (typeof MISSING_FIELDS)[number]) => form.register(name, { valueAsNumber: true });
  // The piles may arrive after the form opens: choose the first one then, never submit an empty pile.
  const firstPile = piles[0]?.id;
  useEffect(() => {
    if (firstPile && !form.getValues("source_pile_id")) form.setValue("source_pile_id", firstPile);
  }, [firstPile, form]);

  const onSubmit = form.handleSubmit(async (v) => {
    const measured = (n: number) => (Number.isNaN(n) ? undefined : n);
    const body: CreateWashPlantRunRequest = {
      date,
      source_pile_id: v.source_pile_id,
      tonnes_fed: measured(v.tonnes_fed),
      hours_run: measured(v.hours_run),
      gold_g: measured(v.gold_g),
      missing_reason: v.missing_reason?.trim() || undefined,
      note: v.note?.trim() || undefined,
    };
    const saved = await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
    if (saved) {
      toast.success(`Wash plant entry for ${saved.source_pile.name} saved`);
      onDone();
    }
  });

  return (
    <form noValidate onSubmit={onSubmit} aria-label="Record a wash plant entry" className={panelClass("card", "flex flex-col gap-4")}>
      {/* ADD-88: opening this form creates nothing; the entry exists only after "Save entry". */}
      <p className="text-sm">
        Saving creates the wash plant entry for <span className="font-semibold">{date}</span>: the source pile, tonnes fed, hours run and gold recovered.
        Nothing is saved until you press <span className="font-semibold">Save entry</span>.
      </p>
      <p className="text-sm text-muted-foreground">Leave a value empty if it was not measured and say why. 0 is a real measurement.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow id="wp-pile" label="Source pile" error={errors.source_pile_id?.message}>
          <NativeSelect className="w-full" {...fieldAria("wp-pile", errors.source_pile_id?.message, true)} {...form.register("source_pile_id")}>
            {piles.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.name} · {ORE_GRADE_LABEL_TEXT[p.grade]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormRow>
        <FormRow id="wp-fed" label="Tonnes fed (t)" error={errors.tonnes_fed?.message}>
          <Input type="number" step="any" min={0} {...fieldAria("wp-fed", errors.tonnes_fed?.message)} {...num("tonnes_fed")} />
        </FormRow>
        <FormRow id="wp-hours" label="Hours run (h)" error={errors.hours_run?.message}>
          <Input type="number" step="any" min={0} max={24} {...fieldAria("wp-hours", errors.hours_run?.message)} {...num("hours_run")} />
        </FormRow>
        <FormRow id="wp-gold" label="Gold recovered (g)" error={errors.gold_g?.message}>
          <Input type="number" step="any" min={0} {...fieldAria("wp-gold", errors.gold_g?.message)} {...num("gold_g")} />
        </FormRow>
      </div>
      <FormRow id="wp-missing" label="Why a value was not measured (if one is empty)" error={errors.missing_reason?.message}>
        <Input autoComplete="off" {...fieldAria("wp-missing", errors.missing_reason?.message)} {...form.register("missing_reason")} />
      </FormRow>
      <FormRow id="wp-note" label="Note (optional)" error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria("wp-note", errors.note?.message)} {...form.register("note")} />
      </FormRow>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Save entry
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

/**
 * Production plan › Wash plant (ADD-47): each day's entry — source pile, tonnes fed, hours run, grams
 * recovered — with a missing value shown as "Not measured — reason" (INV-10). Fed and gold are also
 * their own stage records in the funnel (INV-16).
 */
export function WashPlantPage() {
  const [date, setDate] = useDayParam();
  const canRecord = usePermission("production.record");
  const [recording, setRecording] = useState(false);
  const runs = useWashPlantRuns({ from: addDays(date, -6), to: date, limit: 100 });
  const items = runs.data?.items ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Wash plant"
        actions={<DayPicker date={date} onChange={setDate} />}
      />
      <WashPlantTargets date={date} />
      <h2 className="text-lg font-semibold">Plant runs</h2>
      {canRecord && date <= harareToday() ? (
        recording ? (
          <RunForm date={date} onDone={() => setRecording(false)} />
        ) : (
          <Button type="button" className="self-start" onClick={() => setRecording(true)}>
            <PlusIcon aria-hidden="true" />
            Record the wash plant for {date}
          </Button>
        )
      ) : null}
      {runs.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading wash plant entries" />
      ) : runs.error ? (
        <ErrorState title={problemMessage(runs.error).title} message={problemMessage(runs.error).detail} onRetry={() => void runs.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={FactoryIcon} title="No wash plant entries this week" />
      ) : (
        <Table>
          <TableCaption>Wash plant entries for the week to {date}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Day</TableHead>
              <TableHead>Source pile</TableHead>
              <TableHead className="text-right">Fed (t)</TableHead>
              <TableHead className="text-right">Hours run</TableHead>
              <TableHead className="text-right">Gold (g)</TableHead>
              <TableHead>Recorded</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((run) => (
              <TableRow key={run.id}>
                <TableCell>{run.date}</TableCell>
                <TableCell>
                  <span className="inline-flex flex-wrap items-center gap-2">
                    {run.source_pile.name} <GradeBadge label={run.source_pile.grade} />
                  </span>
                </TableCell>
                <TableCell className="text-right">
                  <Value run={run} value={run.tonnes_fed} unit="t" />
                </TableCell>
                <TableCell className="text-right">
                  <Value run={run} value={run.hours_run} unit="h" />
                </TableCell>
                <TableCell className="text-right">
                  <Value run={run} value={run.gold_g} unit="g" />
                </TableCell>
                <TableCell className="text-sm whitespace-normal">
                  {run.recorded_by_name}, {formatHarare(run.recorded_at)}
                  {run.note ? ` — "${run.note}"` : ""}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
