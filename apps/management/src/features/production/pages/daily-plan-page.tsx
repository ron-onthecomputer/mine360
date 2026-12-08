import { problemMessage, useEquipmentList, useGeofences, useOreGradings, useProductionPlans } from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { harareToday } from "@mine360/domain";
import type { ProductionPlanPeriod } from "@mine360/schemas";
import {
  Button,
  EmptyState,
  ErrorState,
  EstimateBadge,
  PageHeader,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@mine360/ui";
import { CalendarDaysIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { DayPicker } from "../../shared/components/day-picker";
import { useDayParam } from "../../shared/hooks/use-day-param";
import { DayPlanView } from "../components/day-plan";
import { GradingForm, GradingTable } from "../components/ore-grading";
import { PlanEditor } from "../components/plan-editor";
import { shortDay, weekOf } from "../lib/week";

const num = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-GB", { maximumFractionDigits: 2 }));

/** A week is the sum of its days (ADD-44); the totals come from the server. */
function WeekTable({ period, date }: { period: ProductionPlanPeriod; date: string }) {
  return (
    <Table>
      <TableCaption>
        Week {shortDay(period.from)} – {shortDay(period.to)}: the sum of its planned days
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Day</TableHead>
          <TableHead className="text-right">Fuel (L)</TableHead>
          <TableHead className="text-right">Planned (t)</TableHead>
          <TableHead className="text-right">t/L</TableHead>
          <TableHead className="text-right">Expected gold (g)</TableHead>
          <TableHead className="text-right">
            <span className="inline-flex items-center gap-1">
              Forecast (t) <EstimateBadge kind="forecast" />
            </span>
          </TableHead>
          <TableHead className="text-right">
            <span className="inline-flex items-center gap-1">
              Measured (t) <EstimateBadge kind="measured" />
            </span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {period.days.map((d) => (
          <TableRow key={d.date} aria-current={d.date === date ? "date" : undefined} className={d.date === date ? "font-semibold" : undefined}>
            <TableCell>{shortDay(d.date)}</TableCell>
            <TableCell className="text-right tabular-nums">{num(d.totals.fuel_l)}</TableCell>
            <TableCell className="text-right tabular-nums">{num(d.totals.expected_t)}</TableCell>
            <TableCell className="text-right tabular-nums">{num(d.totals.planned_t_per_l)}</TableCell>
            <TableCell className="text-right tabular-nums">{d.totals.expected_gold_g === null ? "Not graded" : num(d.totals.expected_gold_g)}</TableCell>
            <TableCell className="text-right tabular-nums">{num(d.output.forecast_t.value)}</TableCell>
            <TableCell className="text-right tabular-nums">{num(d.output.measured_t.value)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell className="font-semibold">Week</TableCell>
          <TableCell className="text-right font-semibold tabular-nums">{num(period.totals.fuel_l)}</TableCell>
          <TableCell className="text-right font-semibold tabular-nums">{num(period.totals.expected_t)}</TableCell>
          <TableCell className="text-right font-semibold tabular-nums">{num(period.totals.planned_t_per_l)}</TableCell>
          <TableCell className="text-right font-semibold tabular-nums">
            {period.totals.expected_gold_g === null ? "Some days not graded" : num(period.totals.expected_gold_g)}
          </TableCell>
          <TableCell colSpan={2} />
        </TableRow>
      </TableFooter>
    </Table>
  );
}

/**
 * Production plan › Daily plan (ADD-43, ADD-44, ADD-51, ADD-52): the geologist's grading of each
 * work area, the day's fuel and tonnes plan with its expected gold, the forecast after release and
 * the week's sum. The Site manager plans; everything comes from the server.
 */
export function DailyPlanPage() {
  const [date, setDate] = useDayParam();
  const week = weekOf(date);
  const canPlan = usePermission("shift.plan");
  const open = date >= harareToday();
  const [grading, setGrading] = useState(false);
  const [editing, setEditing] = useState(false);
  const gradings = useOreGradings({ from: date, to: date, limit: 100 });
  const plans = useProductionPlans(week);
  const geofences = useGeofences({ limit: 200 });
  const equipment = useEquipmentList({ limit: 200 });
  const areas = (geofences.data?.items ?? []).filter((g) => g.kind === "work_area");
  const plan = plans.data?.days.find((d) => d.date === date) ?? null;
  const failed = gradings.error ?? plans.error ?? geofences.error ?? equipment.error;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Daily plan"
        description="The geologist's grading, the day's fuel and tonnes, and the gold to expect: tonnes × grade. A week is the sum of its days."
        actions={<DayPicker date={date} onChange={setDate} />}
      />
      {failed ? (
        <ErrorState title={problemMessage(failed).title} message={problemMessage(failed).detail} onRetry={() => void Promise.all([gradings.refetch(), plans.refetch()])} />
      ) : gradings.isPending || plans.isPending || geofences.isPending || equipment.isPending ? (
        <Skeleton className="h-64 w-full" aria-label="Loading the plan" />
      ) : (
        <>
          <section aria-labelledby="grading-title" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="grading-title" className="text-lg font-medium">
                Ore grading
              </h2>
              {canPlan && open && !grading ? (
                <Button type="button" variant="outline" onClick={() => setGrading(true)}>
                  <PlusIcon aria-hidden="true" />
                  Enter a grading
                </Button>
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground">Release waits for the grading of its work area for the day.</p>
            {grading ? <GradingForm date={date} areas={areas} onDone={() => setGrading(false)} /> : null}
            <GradingTable gradings={gradings.data?.items ?? []} areas={areas} date={date} />
          </section>

          <section aria-labelledby="plan-title" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="plan-title" className="text-lg font-medium">
                Day plan
              </h2>
              {canPlan && open && !editing ? (
                <Button type="button" onClick={() => setEditing(true)}>
                  {plan ? <PencilIcon aria-hidden="true" /> : <PlusIcon aria-hidden="true" />}
                  {plan ? "Change the plan" : "Plan this day"}
                </Button>
              ) : null}
            </div>
            {editing ? (
              <PlanEditor
                date={date}
                plan={plan}
                machines={equipment.data?.items ?? []}
                areas={areas}
                baseline={plans.data?.baseline_t_per_l ?? null}
                onDone={() => setEditing(false)}
              />
            ) : plan ? (
              <DayPlanView plan={plan} />
            ) : (
              <EmptyState icon={CalendarDaysIcon} title="No plan for this day" description="Plan the fuel per machine and the tonnes per work area." />
            )}
          </section>

          {plans.data && plans.data.days.length > 0 ? (
            <section aria-labelledby="week-title" className="flex flex-col gap-3">
              <h2 id="week-title" className="text-lg font-medium">
                This week
              </h2>
              <WeekTable period={plans.data} date={date} />
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
