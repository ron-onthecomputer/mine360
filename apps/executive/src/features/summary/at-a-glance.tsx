import {
  problemMessage,
  useExecutiveTrend,
  useMachineDay,
} from "@mine360/api-client";
import {
  BUDGET_CATEGORY_LABELS,
  formatQty,
  harareToday,
} from "@mine360/domain";
import type {
  BudgetCategory,
  ExecutiveSummary,
  MachineDayRow,
} from "@mine360/schemas";
import { cn, ErrorState, EvidenceLink, SectionCard } from "@mine360/ui";
import { keepPreviousData } from "@tanstack/react-query";
import {
  BanknoteIcon,
  CoinsIcon,
  FactoryIcon,
  FuelIcon,
  ShieldCheckIcon,
  TriangleAlertIcon,
  TruckIcon,
  UsersIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { addDays, type ExecutivePeriod } from "../shared/period";
import {
  ChartEmpty,
  ChartSkeleton,
  ChartTable,
  ColumnChart,
  DonutChart,
  KpiTile,
  TrendChart,
  type DonutPart,
  type Series,
  type SeriesIndex,
} from "./charts";

const litres = (n: number) => formatQty(n, "L") ?? `${n} L`;
const tonnes = (n: number) => formatQty(n, "t") ?? `${n} t`;
const grams = (n: number) => formatQty(n, "g") ?? `${n} g`;
const usd = (n: number) =>
  `$${n.toLocaleString("en-ZW", { maximumFractionDigits: 0 })}`;
const DAY_TICK = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  timeZone: "UTC",
});
const DAY_LONG = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const tick = (date: string) => DAY_TICK.format(new Date(`${date}T00:00:00Z`));

/** The days the trends cover: a day shows its week so far (7 days ending on it); a week or month shows itself, up to today. */
function trendRange(period: ExecutivePeriod): { from: string; to: string } {
  if (period.view === "day")
    return { from: addDays(period.from, -6), to: period.to };
  const tomorrow = addDays(harareToday(), 1);
  return { from: period.from, to: period.to < tomorrow ? period.to : tomorrow };
}

/** A chart card: the frame stays while it loads; a refetch dims the last render instead of a skeleton. */
function ChartCard({
  title,
  icon,
  description,
  footer,
  loading,
  refreshing,
  className,
  children,
}: {
  title: string;
  icon: typeof FuelIcon;
  description?: ReactNode;
  footer?: ReactNode;
  loading: boolean;
  refreshing: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <SectionCard
      title={title}
      icon={icon}
      description={description}
      footer={footer}
      className={cn("min-w-0", className)}
    >
      {loading ? (
        <ChartSkeleton label={`Loading ${title.toLowerCase()}`} />
      ) : (
        <div className={cn("transition-opacity", refreshing && "opacity-50")}>
          {children}
        </div>
      )}
    </SectionCard>
  );
}

const FUEL_SERIES: Series[] = [
  { key: "issued", label: "Issued from the store", colour: 0 },
  { key: "planned", label: "Planned", colour: 1 },
];
const OUTPUT_SERIES: Series[] = [
  { key: "stockpiled", label: "Stockpiled", colour: 0 },
  { key: "processed", label: "Processed", colour: 1 },
];
const MACHINE_FUEL_SERIES: Series[] = [
  { key: "issued", label: "Issued", colour: 0 },
  { key: "planned", label: "Planned", colour: 1 },
];

/** Each budget category keeps its own colour wherever it appears; "Other" is the neutral grey. */
const CATEGORY_COLOUR: Record<BudgetCategory, SeriesIndex> = {
  fuel: 0,
  parts: 1,
  ppe: 2,
  food: 3,
  transport: 4,
  other: 5,
};

function machineParts(rows: readonly MachineDayRow[]): DonutPart[] {
  const working = rows.filter((r) => r.used && r.people.length > 0).length;
  const nobody = rows.filter((r) => r.used && r.people.length === 0).length;
  return [
    { key: "working", label: "Working", value: working, colour: 0 },
    { key: "nobody", label: "Nobody recorded", value: nobody, colour: 1 },
    {
      key: "idle",
      label: "Not used",
      value: rows.length - working - nobody,
      colour: 2,
    },
  ];
}

export interface AtAGlanceProps {
  summary: ExecutiveSummary | undefined;
  loading: boolean;
  refreshing: boolean;
  period: ExecutivePeriod;
  /** The day the machine charts show (the day, else the period's last day up to today). */
  machinesDate: string;
  /** "view=week&date=…" for links to the period's evidence. */
  periodQuery: string;
}

export function AtAGlance({
  summary: s,
  loading,
  refreshing,
  period,
  machinesDate,
  periodQuery,
}: AtAGlanceProps) {
  const trend = useExecutiveTrend(trendRange(period), {
    placeholderData: keepPreviousData,
  });
  const machines = useMachineDay(
    { date: machinesDate },
    { placeholderData: keepPreviousData },
  );
  const days = trend.data?.days ?? [];
  const machineRows = machines.data?.rows ?? [];
  const dayLabel = DAY_LONG.format(new Date(`${machinesDate}T00:00:00Z`));
  const trendLoading = trend.isPending;
  const trendRefreshing = trend.isPlaceholderData;

  const stage = (name: string) =>
    s?.output.stages.find((st) => st.stage === name)?.quantity ?? null;
  const gold = stage("gold_recovered");
  const processed = stage("processed");
  const stockpiled = stage("stockpiled");
  const openProblems = s ? s.problems.reduce((n, p) => n + p.open, 0) : 0;
  const criticalOpen = s
    ? s.problems.reduce((n, p) => n + p.critical_open, 0)
    : 0;
  const resolved = s ? s.problems.reduce((n, p) => n + p.resolved, 0) : 0;

  const fuelDays = days.map((d) => ({
    date: d.date,
    issued: d.fuel_issued_l,
    planned: d.fuel_planned_l,
  }));
  const outputDays = days.map((d) => ({
    date: d.date,
    stockpiled: d.stockpiled_t,
    processed: d.processed_t,
  }));
  const anyFuelDay = days.some(
    (d) => d.fuel_issued_l > 0 || d.fuel_planned_l !== null,
  );
  const anyOutputDay = days.some(
    (d) => d.stockpiled_t !== null || d.processed_t !== null,
  );

  const cash = s
    ? s.cash.categories
        .map((c) => {
          const within = Number(c.within_plan.amount);
          const outside = Number(c.outside_plan.amount);
          const waiting = Number(c.waiting.amount);
          return {
            category: c.category,
            label: BUDGET_CATEGORY_LABELS[c.category],
            within,
            outside,
            waiting,
            total: within + outside + waiting,
          };
        })
        .filter((c) => c.total > 0)
    : [];
  const cashParts: DonutPart[] = cash.map((c) => ({
    key: c.category,
    label: c.label,
    value: c.total,
    colour: CATEGORY_COLOUR[c.category],
  }));
  const machineFuel = machineRows
    .filter((r) => r.fuel_planned_l !== null || r.fuel_issued_l > 0)
    .map((r) => ({
      name: r.equipment.code,
      issued: r.fuel_issued_l,
      planned: r.fuel_planned_l ?? 0,
    }));

  const attendance: DonutPart[] = s
    ? [
        {
          key: "present",
          label: "Present",
          value: s.attendance.present,
          colour: 0,
        },
        { key: "late", label: "Late", value: s.attendance.late, colour: 1 },
        {
          key: "absent",
          label: "Absent",
          value: s.attendance.absent,
          colour: 2,
        },
        {
          key: "leave",
          label: "On leave",
          value: s.attendance.leave,
          colour: 3,
        },
      ]
    : [];
  const marks = attendance.reduce((n, p) => n + p.value, 0);
  const machineSplit = machineParts(machineRows);
  const nobodyOn = machineRows
    .filter((r) => r.used && r.people.length === 0)
    .map((r) => r.equipment.code);

  return (
    <section aria-labelledby="at-a-glance" className="flex flex-col gap-4">
      <h2 id="at-a-glance" className="text-lg font-medium">
        At a glance
      </h2>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-3">
        <KpiTile
          label="Gold recovered"
          icon={CoinsIcon}
          loading={loading}
          value={gold === null ? "Not recorded" : grams(gold)}
          sub={
            s?.output.expected_gold_g.value != null
              ? `Plan ${grams(s.output.expected_gold_g.value)} · measured`
              : "Measured at the smelt house"
          }
        />
        <KpiTile
          label="Tonnes processed"
          icon={FactoryIcon}
          loading={loading}
          value={processed === null ? "Not recorded" : tonnes(processed)}
          sub={
            stockpiled === null
              ? "Stockpiled: not recorded"
              : `Stockpiled ${tonnes(stockpiled)} · measured`
          }
        />
        <KpiTile
          label="Fuel issued"
          icon={FuelIcon}
          loading={loading}
          value={s ? litres(s.fuel.issued_l) : "—"}
          sub={
            s && s.fuel.planned_l > 0
              ? `of ${litres(s.fuel.planned_l)} planned (${Math.round((s.fuel.issued_l / s.fuel.planned_l) * 100)}%)`
              : "No fuel plan in the period"
          }
        />
        {/* <KpiTile
          label="Open problems"
          icon={criticalOpen > 0 ? TriangleAlertIcon : ShieldCheckIcon}
          tone={criticalOpen > 0 ? "warning" : "default"}
          loading={loading}
          value={openProblems}
          sub={`${criticalOpen} safety stop(s) · ${resolved} resolved`}
        /> */}
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <ChartCard
          title="Fuel per day"
          icon={FuelIcon}
          description="Litres issued from the store against the day's plan."
          footer={
            <EvidenceLink to={`/plan?date=${machinesDate}`}>
              The plan
            </EvidenceLink>
          }
          loading={trendLoading}
          refreshing={trendRefreshing}
          className="xl:col-span-2"
        >
          {trend.isError ? (
            <ErrorState
              message={problemMessage(trend.error).detail}
              onRetry={() => void trend.refetch()}
            />
          ) : !anyFuelDay ? (
            <ChartEmpty
              icon={FuelIcon}
              title="No fuel planned or issued"
              description="Nothing in these days yet."
            />
          ) : (
            <TrendChart
              label="Fuel per day"
              data={fuelDays}
              series={FUEL_SERIES}
              area="issued"
              format={litres}
              tickFormat={tick}
            />
          )}
        </ChartCard>

        <ChartCard
          title="Cash per category"
          icon={BanknoteIcon}
          description="USD requested in the period: approved within or outside the budget, or waiting."
          footer={
            <EvidenceLink to={`/cash?${periodQuery}`}>
              Every request
            </EvidenceLink>
          }
          loading={loading}
          refreshing={refreshing}
        >
          {cash.length === 0 ? (
            <ChartEmpty
              icon={BanknoteIcon}
              title="No cash requested"
              description="No request in this period."
            />
          ) : (
            <div className="flex flex-col gap-2">
              <DonutChart
                label="Cash per category"
                parts={cashParts}
                format={usd}
              />
              <ChartTable
                caption="Cash per category: within the budget, outside it, waiting"
                columns={[
                  "Category",
                  "Within the budget",
                  "Outside the budget",
                  "Waiting",
                  "Total",
                ]}
                rows={cash.map((c) => [
                  c.label,
                  usd(c.within),
                  usd(c.outside),
                  usd(c.waiting),
                  usd(c.total),
                ])}
              />
            </div>
          )}
        </ChartCard>

        <ChartCard
          title="Output per day"
          icon={FactoryIcon}
          description="Tonnes stockpiled and processed, as measured."
          loading={trendLoading}
          refreshing={trendRefreshing}
          className="xl:col-span-2"
        >
          {trend.isError ? null : !anyOutputDay ? (
            <ChartEmpty
              icon={FactoryIcon}
              title="Nothing recorded yet"
              description="No stockpile or plant records in these days."
            />
          ) : (
            <TrendChart
              label="Output per day"
              data={outputDays}
              series={OUTPUT_SERIES}
              area="stockpiled"
              format={tonnes}
              tickFormat={tick}
            />
          )}
        </ChartCard>

        <ChartCard
          title={`Fuel per machine, ${dayLabel}`}
          icon={FuelIcon}
          description="Litres issued against each machine's plan."
          loading={machines.isPending}
          refreshing={machines.isPlaceholderData}
        >
          {machines.isError ? (
            <ErrorState
              message={problemMessage(machines.error).detail}
              onRetry={() => void machines.refetch()}
            />
          ) : machineFuel.length === 0 ? (
            <ChartEmpty
              icon={FuelIcon}
              title="No fuel plan for this day"
              description="A Site manager plans each day's fuel; nothing is issued without it."
            />
          ) : (
            <ColumnChart
              label="Fuel per machine"
              data={machineFuel}
              series={MACHINE_FUEL_SERIES}
              format={litres}
            />
          )}
        </ChartCard>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <ChartCard
          title="People on shift"
          icon={UsersIcon}
          description="Attendance marks in the period."
          loading={loading}
          refreshing={refreshing}
        >
          {marks === 0 ? (
            <ChartEmpty
              icon={UsersIcon}
              title="No attendance marked"
              description="Nobody was marked on a shift in this period."
            />
          ) : (
            <DonutChart
              label="Attendance"
              parts={attendance}
              centre={`${Math.round(((s?.attendance.present ?? 0) / marks) * 100)}%`}
              centreLabel="present"
            />
          )}
        </ChartCard>

        <ChartCard
          title={`Machines on ${dayLabel}`}
          icon={TruckIcon}
          description="Who was running, and what stood still."
          footer={
            <EvidenceLink to={`/machines?date=${machinesDate}`}>
              Who ran each machine
            </EvidenceLink>
          }
          loading={machines.isPending}
          refreshing={machines.isPlaceholderData}
        >
          {machines.isError ? null : machineRows.length === 0 ? (
            <ChartEmpty icon={TruckIcon} title="No machines in the register" />
          ) : (
            <div className="flex flex-col gap-3">
              <DonutChart
                label="Machines"
                parts={machineSplit}
                centre={`${machineSplit[0]?.value ?? 0}/${machineRows.length}`}
                centreLabel="working"
              />
              {nobodyOn.length > 0 ? (
                <p className="flex items-start gap-1.5 text-xs text-warning-soft-foreground dark:text-warning">
                  <TriangleAlertIcon
                    aria-hidden="true"
                    className="mt-0.5 size-3.5 shrink-0"
                  />
                  <span>
                    Used with nobody recorded:{" "}
                    <span className="font-semibold">{nobodyOn.join(", ")}</span>
                  </span>
                </p>
              ) : null}
            </div>
          )}
        </ChartCard>
      </div>
    </section>
  );
}
