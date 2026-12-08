import { zodResolver } from "@hookform/resolvers/zod";
import { problemMessage, useArchiveStockpileMutation, useCreateStockpileMutation, useIdempotentSubmit, useStockpileSummary, useTripCounts } from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { formatHarare, formatQty } from "@mine360/domain";
import { StockpileForm, type EstimateValue, type StockpileDay } from "@mine360/schemas";
import {
  Button,
  EmptyState,
  ErrorState,
  EstimateBadge,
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
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@mine360/ui";
import { ArchiveIcon, LayersIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { DayPicker } from "../../shared/components/day-picker";
import { useActionSubmit } from "../../shared/hooks/use-action-submit";
import { useDayParam } from "../../shared/hooks/use-day-param";
import { GradeBadge } from "../components/ore-grading";

const tonnes = (e: EstimateValue) => (e.value === null ? "—" : (formatQty(e.value, "t") ?? "—"));

function NewPileForm({ onDone }: { onDone: () => void }) {
  const form = useForm<StockpileForm>({ resolver: zodResolver(StockpileForm), defaultValues: { name: "", grade: "high" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useCreateStockpileMutation();
  const action = useActionSubmit({ setError: form.setError, fields: ["name", "grade"] });
  const onSubmit = form.handleSubmit(async (v) => {
    const saved = await action.run(v, (idempotencyKey) => mutation.mutateAsync({ body: v, idempotencyKey }));
    if (saved) {
      toast.success(`${saved.name} opened: the guard can count trips to it`);
      onDone();
    }
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Open a pile" className={panelClass("well", "flex flex-col gap-3")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormRow id="pile-name" label="Pile name" error={errors.name?.message} hint="e.g. HG-2 North rich seam">
          <Input autoComplete="off" {...fieldAria("pile-name", errors.name?.message, true)} {...form.register("name")} />
        </FormRow>
        <FormRow id="pile-grade" label="Grade" error={errors.grade?.message}>
          <NativeSelect className="w-full" {...fieldAria("pile-grade", errors.grade?.message, true)} {...form.register("grade")}>
            <NativeSelectOption value="high">High grade</NativeSelectOption>
            <NativeSelectOption value="low">Low grade</NativeSelectOption>
          </NativeSelect>
        </FormRow>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Open pile
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

/** Archive a pile: the guard can no longer count trips to it. Needs the server (INV-23); Retry keeps the key (INV-09). */
function ArchiveButton({ day }: { day: StockpileDay }) {
  const mutation = useArchiveStockpileMutation();
  const submit = useIdempotentSubmit();
  const archive = async () => {
    try {
      const saved = await submit.run({ archive: day.pile.id }, (idempotencyKey) => mutation.mutateAsync({ pileId: day.pile.id, idempotencyKey }));
      toast.success(`${saved.name} archived: no more trips can be counted to it`);
    } catch (error) {
      toast.error(`Not saved. ${problemMessage(error).detail}`);
    }
  };
  return (
    <NeedsConnectionButton size="sm" variant="outline" onClick={() => void archive()}>
      <ArchiveIcon aria-hidden="true" />
      <span aria-hidden="true">Archive</span>
      <span className="sr-only">{`Archive ${day.pile.name}`}</span>
    </NeedsConnectionButton>
  );
}

/** The gate log of the day: every tap and undo with its time and who made it (transparency, ADD-49). */
function GateLog({ date }: { date: string }) {
  const taps = useTripCounts({ date, limit: 200 });
  const items = taps.data?.items ?? [];
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Gate log ({items.length} taps)</summary>
      {taps.error ? (
        <p className="text-sm">{problemMessage(taps.error).detail}</p>
      ) : (
        <ol className="flex flex-col gap-1 text-sm">
          {items.map((t) => (
            <li key={t.id}>
              <time dateTime={t.tapped_at} className="tabular">
                {formatHarare(t.tapped_at, "time")}
              </time>{" "}
              · {t.kind === "undo" ? "Undo" : t.undone ? "Trip (undone)" : "Trip"} · {t.counted_by_name}
              {t.recorded_at.slice(0, 16) !== t.tapped_at.slice(0, 16) ? ` · reached the server ${formatHarare(t.recorded_at, "time")}` : ""}
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

/**
 * Production plan › Stockpile (ADD-46, ADD-49, ADD-50): each pile's trips counted by the gate guard,
 * the estimate (trips × the average designed load of the day's tippers, its assumptions listed) beside
 * any measured survey (never merged, INV-11), and what the wash plant took from it.
 */
export function StockpilePage() {
  const [date, setDate] = useDayParam();
  const summary = useStockpileSummary({ date });
  const canPlan = usePermission("shift.plan");
  const [opening, setOpening] = useState(false);
  const data = summary.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Stockpile"
        description="Trips counted at the gate per pile, the tonnes they stand for, and any measured survey beside them."
        actions={<DayPicker date={date} onChange={setDate} />}
      />
      {canPlan ? (
        opening ? (
          <NewPileForm onDone={() => setOpening(false)} />
        ) : (
          <Button type="button" variant="outline" className="self-start" onClick={() => setOpening(true)}>
            <PlusIcon aria-hidden="true" />
            Open a pile
          </Button>
        )
      ) : null}
      {summary.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading the stockpiles" />
      ) : !data ? (
        <ErrorState title={problemMessage(summary.error).title} message={problemMessage(summary.error).detail} onRetry={() => void summary.refetch()} />
      ) : data.piles.length === 0 ? (
        <EmptyState icon={LayersIcon} title="No piles" description="Open a pile so the gate guard can count trips to it." />
      ) : (
        <>
          <section aria-labelledby="capacity-title" className={panelClass("well", "flex flex-col gap-1 text-sm")}>
            <h2 id="capacity-title" className="font-semibold">
              Tonnes per trip: {data.carry_capacity.avg_t === null ? "not known" : formatQty(data.carry_capacity.avg_t, "t")}
            </h2>
            <ul className="text-muted-foreground">
              {data.carry_capacity.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </section>
          <Table>
            <TableCaption>Stockpiles on {date}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Pile</TableHead>
                <TableHead>Grade</TableHead>
                <TableHead className="text-right">Trips</TableHead>
                <TableHead>Last trip</TableHead>
                <TableHead className="text-right">
                  <span className="inline-flex items-center gap-1">
                    Tonnes <EstimateBadge kind="count_estimate" />
                  </span>
                </TableHead>
                <TableHead className="text-right">
                  <span className="inline-flex items-center gap-1">
                    Tonnes <EstimateBadge kind="measured" />
                  </span>
                </TableHead>
                <TableHead className="text-right">Fed to the plant (t)</TableHead>
                {canPlan ? <TableHead>Actions</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.piles.map((day) => (
                <TableRow key={day.pile.id}>
                  <TableCell className="font-medium">
                    {day.pile.name}
                    {day.pile.active ? null : <span className="ml-2 text-sm text-muted-foreground">(archived)</span>}
                  </TableCell>
                  <TableCell>
                    <GradeBadge label={day.pile.grade} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{day.trips}</TableCell>
                  <TableCell>{day.last_trip_at ? formatHarare(day.last_trip_at, "time") : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{tonnes(day.estimated_t)}</TableCell>
                  <TableCell className="text-right tabular-nums">{day.measured_t.value === null ? "Not surveyed" : tonnes(day.measured_t)}</TableCell>
                  <TableCell className="text-right tabular-nums">{day.fed_t === null ? "—" : day.fed_t}</TableCell>
                  {canPlan ? <TableCell>{day.pile.active ? <ArchiveButton day={day} /> : null}</TableCell> : null}
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={2} className="font-semibold">
                  Day total
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{data.totals.trips}</TableCell>
                <TableCell />
                <TableCell className="text-right font-semibold tabular-nums">{tonnes(data.totals.estimated_t)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{data.totals.measured_t.value === null ? "—" : tonnes(data.totals.measured_t)}</TableCell>
                <TableCell colSpan={canPlan ? 2 : 1} />
              </TableRow>
            </TableFooter>
          </Table>
          <GateLog date={date} />
        </>
      )}
    </div>
  );
}
