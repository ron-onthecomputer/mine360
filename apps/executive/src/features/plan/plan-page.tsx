import { problemMessage, useProductionPlans } from "@mine360/api-client";
import { formatQty, harareToday, ORE_GRADE_LABEL_TEXT } from "@mine360/domain";
import type { DailyPlan, EstimateValue } from "@mine360/schemas";
import {
  EstimateBadge,
  ErrorState,
  FigureRow,
  PageHeader,
  SectionCard,
  Skeleton,
} from "@mine360/ui";
import {
  CalendarRangeIcon,
  CalendarX2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { PeriodSwitch } from "../shared/period-switch";
import { addDays, usePeriod } from "../shared/period";

const DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dayName = (date: string) => DAY.format(new Date(`${date}T00:00:00Z`));

/** The plan's own figure as an "Expected" estimate, its assumptions the plan's lines (INV-11, INV-15). */
function planned(
  value: number | null,
  unit: string,
  assumptions: string[],
): EstimateValue {
  return {
    kind: "expected",
    value,
    unit,
    available: value !== null,
    assumptions,
  };
}

function DayPlan({ plan, today }: { plan: DailyPlan; today: string }) {
  const areas = plan.area_lines.map((a) =>
    a.grading
      ? `${a.work_area.name}: ${a.planned_t} t × ${a.grading.grade_g_per_t} g/t (${ORE_GRADE_LABEL_TEXT[a.grading.label]})${a.expected_gold_g === null ? "" : ` = ${a.expected_gold_g} g`}`
      : `${a.work_area.name}: ${a.planned_t} t, not graded yet`,
  );
  const fuel = plan.fuel_lines.map(
    (f) =>
      `${f.equipment.code}: ${f.fuel_l} L fuel, ${f.oil_l} L oil, ${f.grease_kg} kg grease`,
  );
  const tpl = plan.totals.planned_t_per_l;
  const items = [
    {
      label: `Expected tonnes on ${dayName(plan.date)}`,
      value: planned(
        plan.totals.expected_t,
        "t",
        areas.length > 0 ? areas : ["No work area planned"],
      ),
    },
    {
      label: `Expected gold on ${dayName(plan.date)}`,
      value: planned(
        plan.totals.expected_gold_g,
        "g",
        plan.totals.expected_gold_g === null
          ? ["A planned work area has no ore grading yet", ...areas]
          : ["Tonnes × each area's grade", ...areas],
      ),
    },
  ];
  // ADD-44, INV-15: once machines work, the server's forecast for today, labelled as an estimate.
  if (plan.date === today)
    items.push(
      { label: "Forecast tonnes today", value: plan.output.forecast_t },
      { label: "Forecast gold today", value: plan.output.forecast_gold_g },
    );
  if (plan.date <= today)
    items.push({
      label: `Measured tonnes on ${dayName(plan.date)}`,
      value: plan.output.measured_t,
    });

  return (
    <SectionCard
      title={dayName(plan.date)}
      as="h3"
      description={`Planned by ${plan.set_by_name}${plan.note ? ` — ${plan.note}` : ""}`}
    >
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
        <div>
          <dt className="text-muted-foreground">Fuel</dt>
          <dd className="tabular font-medium">
            {formatQty(plan.totals.fuel_l, "L")}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Oil</dt>
          <dd className="tabular font-medium">
            {formatQty(plan.totals.oil_l, "L")}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Grease</dt>
          <dd className="tabular font-medium">{plan.totals.grease_kg} kg</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Planned t/L</dt>
          <dd className="tabular font-medium">
            {tpl === null ? "Not known" : `${tpl} t/L`}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Site baseline</dt>
          <dd className="tabular font-medium">
            {plan.baseline_t_per_l === null
              ? "Not set"
              : `${plan.baseline_t_per_l} t/L`}
          </dd>
        </div>
      </dl>
      <FigureRow label={`Output on ${dayName(plan.date)}`} items={items} />
      {plan.actual ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <EstimateBadge kind={plan.actual.stockpile_t.kind} />
          Actual{" "}
          {plan.actual.actual_t_per_l === null
            ? "t/L not known yet"
            : `${plan.actual.actual_t_per_l} t/L`}{" "}
          ({plan.actual.stockpile_t.value ?? "?"} t on the stockpiles ÷{" "}
          {plan.actual.fuel_issued_l} L issued)
          {plan.actual.below_baseline ? (
            <span className="inline-flex items-center gap-1 font-semibold text-warning-soft-foreground dark:text-warning">
              <TriangleAlertIcon aria-hidden="true" className="size-4" />
              Below the baseline — most fuel:{" "}
              {plan.actual.top_fuel
                .map((t) => `${t.equipment_code} ${t.litres} L`)
                .join(", ")}
            </span>
          ) : null}
        </p>
      ) : null}
      <details className="text-sm">
        <summary className="min-h-9 cursor-pointer font-medium">
          Fuel plan per machine
        </summary>
        <ul className="mt-1 list-disc pl-5 text-muted-foreground">
          {fuel.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      </details>
    </SectionCard>
  );
}

/**
 * ADD-57: the plan for future days and weeks (litres, t/L, grade → expected tonnes and gold, with
 * their assumptions), and today's forecast after release. Every figure is labelled as what it is.
 */
export function PlanPage() {
  const [period, setPeriod] = usePeriod("week", true);
  const last = addDays(period.to, -1);
  const plans = useProductionPlans({ from: period.from, to: last });
  const today = harareToday();
  const days: string[] = [];
  for (let d = period.from; d < period.to; d = addDays(d, 1)) days.push(d);
  const data = plans.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Plan and forecast"
        description="
        Site manager's plan: fuel, oil and grease per day. All plans and forecasts are estimates."
      />
      <PeriodSwitch period={period} onChange={setPeriod} allowFuture />
      {plans.isPending ? (
        <Skeleton className="h-80 w-full" aria-label="Loading the plan" />
      ) : plans.isError ? (
        <ErrorState
          message={problemMessage(plans.error).detail}
          onRetry={() => void plans.refetch()}
        />
      ) : data ? (
        <>
          <SectionCard
            title={`${period.label} in total`}
            icon={CalendarRangeIcon}
            description={`The sum of ${data.days.length} planned day(s) out of ${days.length}.`}
          >
            <FigureRow
              label="The period's plan"
              items={[
                {
                  label: "Fuel planned",
                  value: planned(data.totals.fuel_l, "L", [
                    `Oil ${data.totals.oil_l} L, grease ${data.totals.grease_kg} kg`,
                  ]),
                },
                {
                  label: "Expected tonnes",
                  value: planned(
                    data.days.length > 0 ? data.totals.expected_t : null,
                    "t",
                    data.days.length > 0
                      ? [
                          data.totals.planned_t_per_l === null
                            ? "No fuel planned"
                            : `${data.totals.planned_t_per_l} t/L planned`,
                        ]
                      : ["No plan for the period yet"],
                  ),
                },
                {
                  label: "Expected gold",
                  value: planned(
                    data.days.length > 0 ? data.totals.expected_gold_g : null,
                    "g",
                    data.days.length === 0
                      ? ["No plan for the period yet"]
                      : data.totals.expected_gold_g === null
                        ? ["A planned area has no ore grading yet"]
                        : ["Tonnes × each area's grade"],
                  ),
                },
              ]}
            />
          </SectionCard>
          <div className="flex flex-col gap-4">
            {days.map((d) => {
              const plan = data.days.find((p) => p.date === d);
              return plan ? (
                <DayPlan key={d} plan={plan} today={today} />
              ) : (
                <section
                  key={d}
                  aria-label={dayName(d)}
                  className="flex items-center gap-2 rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground"
                >
                  <CalendarX2Icon aria-hidden="true" className="size-4" />
                  <span className="font-medium text-foreground">
                    {dayName(d)}
                  </span>
                  : no plan yet
                </section>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}
