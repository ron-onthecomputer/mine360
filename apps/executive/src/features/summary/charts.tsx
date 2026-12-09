import { cn, Skeleton } from "@mine360/ui";
import { ChartNoAxesColumnIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";

/**
 * The Boss's charts (Recharts), following the dataviz method: one axis, thin marks (2 px lines,
 * ≤ 24 px bars with a 4 px rounded data-end), a 10 % area wash, hairline grid, a legend for two or
 * more series, values in text tokens, a tooltip on every mark, and a table view. Colours are the
 * validated chart tokens in a fixed order for this portal: teal, orange, purple, amber, blue (teal
 * and blue never sit side by side; purple and blue are kept apart for colour-blind readers). Slot 5
 * is the neutral grey reserved for "Other".
 */
const SERIES_COLOURS = [
  "var(--chart-3)",
  "var(--chart-2)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-1)",
  "var(--muted-foreground)",
] as const;
export type SeriesIndex = 0 | 1 | 2 | 3 | 4 | 5;

export interface Series {
  key: string;
  label: string;
  colour: SeriesIndex;
}

/** jsdom and the first paint have no layout: charts start at this size, then follow their box. */
const INITIAL = { width: 560, height: 220 };
const AXIS = {
  stroke: "var(--border)",
  tick: { fill: "var(--muted-foreground)", fontSize: 11 },
  tickLine: false,
} as const;

/** The tooltip: the value leads, the series follows with a short line key in its colour. */
function ChartTooltip({
  active,
  payload,
  label,
  format,
  labelFormat,
}: TooltipContentProps<number, string> & {
  format: (n: number) => string;
  labelFormat?: (l: string) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-32 rounded-lg border bg-popover px-3 py-2 text-popover-foreground shadow-lg">
      {label !== undefined ? (
        <p className="mb-1 text-xs text-muted-foreground">
          {labelFormat ? labelFormat(String(label)) : String(label)}
        </p>
      ) : null}
      <ul className="flex flex-col gap-1">
        {payload.map((p) => (
          <li key={String(p.dataKey)} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-3 rounded-full"
              style={{
                background: p.color ?? (p.payload as { fill?: string })?.fill,
              }}
            />
            <span className="tabular text-sm font-semibold">
              {p.value === null || p.value === undefined
                ? "Not recorded"
                : format(Number(p.value))}
            </span>
            <span className="text-xs text-muted-foreground">{p.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One legend for two or more series; identity comes from the swatch, never the text colour. */
export function Legend({
  series,
  shape = "rect",
}: {
  series: readonly Series[];
  shape?: "rect" | "line";
}) {
  if (series.length < 2) return null;
  return (
    <ul
      aria-label="Legend"
      className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
    >
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn(
              "inline-block",
              shape === "line"
                ? "h-0.5 w-3.5 rounded-full"
                : "size-2.5 rounded-[3px]",
            )}
            style={{ background: SERIES_COLOURS[s.colour] }}
          />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

/** The table view every chart carries: the same numbers without colour or hover. */
export function ChartTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: readonly string[];
  rows: readonly (readonly ReactNode[])[];
}) {
  return (
    <details className="text-xs">
      <summary className="min-h-9 cursor-pointer py-2 font-medium text-muted-foreground hover:text-foreground">
        View as table
      </summary>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b">
              {columns.map((c, i) => (
                <th
                  key={c}
                  scope="col"
                  className={cn("py-1 pr-2 font-medium", i > 0 && "text-right")}
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className="border-b last:border-0">
                {row.map((cell, i) =>
                  i === 0 ? (
                    <th key={i} scope="row" className="py-1 pr-2 font-normal">
                      {cell}
                    </th>
                  ) : (
                    <td key={i} className="tabular py-1 text-right">
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export interface TrendChartProps {
  label: string;
  /** One row per day: `date` plus one number (or null = not recorded) per series key. */
  data: readonly Record<string, string | number | null>[];
  /** Lines in order; the `area` series also gets a soft wash under its line. */
  series: readonly Series[];
  area?: string;
  format: (n: number) => string;
  tickFormat: (date: string) => string;
  height?: number;
}

/** Values over days: 2 px lines, an optional 10 % wash under one series, a crosshair tooltip. */
export function TrendChart({
  label,
  data,
  series,
  area,
  format,
  tickFormat,
  height = 220,
}: TrendChartProps) {
  return (
    <figure aria-label={label} className="flex flex-col gap-2">
      <Legend series={series} shape="line" />
      <div style={{ height }}>
        <ResponsiveContainer
          width="100%"
          height="100%"
          initialDimension={{ ...INITIAL, height }}
        >
          <ComposedChart
            data={[...data]}
            margin={{ top: 8, right: 8, bottom: 0, left: -12 }}
          >
            <defs>
              {series.map((s) => (
                <linearGradient
                  key={s.key}
                  id={`wash-${s.key}`}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop
                    offset="0%"
                    stopColor={SERIES_COLOURS[s.colour]}
                    stopOpacity={0.18}
                  />
                  <stop
                    offset="100%"
                    stopColor={SERIES_COLOURS[s.colour]}
                    stopOpacity={0}
                  />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="date"
              tickFormatter={tickFormat}
              {...AXIS}
              axisLine={false}
              minTickGap={12}
            />
            <YAxis
              {...AXIS}
              axisLine={false}
              width={48}
              tickFormatter={(n: number) => n.toLocaleString("en-ZW")}
            />
            <Tooltip
              cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }}
              content={(props) => (
                <ChartTooltip
                  {...(props as TooltipContentProps<number, string>)}
                  format={format}
                  labelFormat={tickFormat}
                />
              )}
            />
            {series.map((s) =>
              s.key === area ? (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={SERIES_COLOURS[s.colour]}
                  strokeWidth={2}
                  fill={`url(#wash-${s.key})`}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
                  connectNulls
                  isAnimationActive={false}
                />
              ) : (
                <Line
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={SERIES_COLOURS[s.colour]}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
                  connectNulls
                  isAnimationActive={false}
                />
              ),
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <ChartTable
        caption={label}
        columns={["Day", ...series.map((s) => s.label)]}
        rows={data.map((d) => [
          tickFormat(String(d.date)),
          ...series.map((s) =>
            d[s.key] === null || d[s.key] === undefined
              ? "Not recorded"
              : format(Number(d[s.key])),
          ),
        ])}
      />
    </figure>
  );
}

export interface ColumnChartProps {
  label: string;
  /** One row per category: `name` plus one number per series key. */
  data: readonly Record<string, string | number>[];
  series: readonly Series[];
  stacked?: boolean;
  /** Whole counts (problems): no 0.25 ticks. */
  integer?: boolean;
  format: (n: number) => string;
  height?: number;
}

/** Columns per category, grouped or stacked; ≤ 24 px wide with a 4 px rounded top. */
export function ColumnChart({
  label,
  data,
  series,
  stacked = false,
  integer = false,
  format,
  height = 220,
}: ColumnChartProps) {
  // Many categories on a narrow screen: angle the names so they never collide.
  const crowded = data.length > 5;
  return (
    <figure aria-label={label} className="flex flex-col gap-2">
      <Legend series={series} />
      <div style={{ height }}>
        <ResponsiveContainer
          width="100%"
          height="100%"
          initialDimension={{ ...INITIAL, height }}
        >
          <ComposedChart
            data={[...data]}
            margin={{ top: 8, right: 8, bottom: 0, left: -12 }}
            barGap={2}
            barCategoryGap="28%"
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="name"
              {...AXIS}
              axisLine={false}
              interval={0}
              angle={crowded ? -40 : 0}
              textAnchor={crowded ? "end" : "middle"}
              height={crowded ? 48 : 30}
            />
            <YAxis
              {...AXIS}
              axisLine={false}
              width={48}
              allowDecimals={!integer}
              tickFormatter={(n: number) => n.toLocaleString("en-ZW")}
            />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.6 }}
              content={(props) => (
                <ChartTooltip
                  {...(props as TooltipContentProps<number, string>)}
                  format={format}
                />
              )}
            />
            {series.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                fill={SERIES_COLOURS[s.colour]}
                maxBarSize={24}
                stackId={stacked ? "stack" : undefined}
                // The data-end is rounded: the top of a single column, or of the last segment of a stack.
                radius={!stacked || i === series.length - 1 ? [4, 4, 0, 0] : 0}
                stroke={stacked ? "var(--card)" : undefined}
                strokeWidth={stacked ? 1 : 0}
                isAnimationActive={false}
              />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <ChartTable
        caption={label}
        columns={[" ", ...series.map((s) => s.label)]}
        rows={data.map((d) => [
          String(d.name),
          ...series.map((s) => format(Number(d[s.key] ?? 0))),
        ])}
      />
    </figure>
  );
}

export interface DonutPart {
  key: string;
  label: string;
  value: number;
  colour: SeriesIndex;
}

/**
 * One whole split into a few parts with a legend of amounts and shares: a donut with the headline in
 * the middle, or a full pie (`centre` left out).
 */
export function DonutChart({
  label,
  parts,
  centre,
  centreLabel,
  format = (n) => n.toLocaleString("en-ZW"),
}: {
  label: string;
  parts: readonly DonutPart[];
  centre?: ReactNode;
  centreLabel?: string;
  format?: (n: number) => string;
}) {
  const pie = centre === undefined;
  const total = parts.reduce((s, p) => s + p.value, 0);
  const share = (n: number) => `${Math.round((n / (total || 1)) * 100)}%`;
  const shown = parts.filter((p) => p.value > 0);
  return (
    <figure
      aria-label={label}
      className="flex flex-col items-center gap-3 sm:flex-row sm:items-center sm:gap-5"
    >
      <div className="relative size-40 shrink-0">
        <ResponsiveContainer
          width="100%"
          height="100%"
          initialDimension={{ width: 160, height: 160 }}
        >
          <PieChart>
            <Tooltip
              content={(props) => (
                <ChartTooltip
                  {...(props as TooltipContentProps<number, string>)}
                  format={(n) => `${format(n)} (${share(n)})`}
                />
              )}
            />
            <Pie
              data={[...shown]}
              dataKey="value"
              nameKey="label"
              innerRadius={pie ? 0 : "68%"}
              outerRadius="100%"
              paddingAngle={shown.length > 1 ? 2 : 0}
              cornerRadius={4}
              stroke="var(--card)"
              strokeWidth={2}
              isAnimationActive={false}
            >
              {shown.map((p) => (
                <Cell key={p.key} fill={SERIES_COLOURS[p.colour]} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        {pie ? null : (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-2xl font-semibold leading-none">
              {centre}
            </span>
            <span className="mt-1 max-w-24 text-[11px] leading-tight text-muted-foreground">
              {centreLabel}
            </span>
          </div>
        )}
      </div>
      <ul aria-label="Legend" className="flex w-full flex-col gap-2 text-sm">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block size-2.5 shrink-0 rounded-[3px]"
              style={{ background: SERIES_COLOURS[p.colour] }}
            />
            <span className="flex-1 text-muted-foreground">{p.label}</span>
            <span className="tabular font-semibold">{format(p.value)}</span>
            <span className="tabular w-10 text-right text-xs text-muted-foreground">
              {share(p.value)}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** A headline figure (the stat tile): label, big value and what it is measured against. */
export function KpiTile({
  label,
  value,
  sub,
  icon: Icon,
  tone = "default",
  loading,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon: LucideIcon;
  tone?: "default" | "warning";
  loading?: boolean;
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        "flex min-w-0 flex-col gap-2 bg-card p-4 shadow-card ring-1 ring-border",
        tone === "warning" &&
          "bg-warning-soft text-warning-soft-foreground ring-warning/50",
      )}
    >
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="flex size-7 items-center justify-center rounded-lg bg-muted">
          <Icon aria-hidden="true" className="size-4" />
        </span>
        {label}
      </p>
      {loading ? (
        <>
          <Skeleton className="h-9 w-28" />
          <Skeleton className="h-3 w-36" />
        </>
      ) : (
        <>
          <p className="text-3xl font-semibold tracking-tight lg:text-4xl">
            {value}
          </p>
          {sub ? <p className="text-xs text-muted-foreground">{sub}</p> : null}
        </>
      )}
    </section>
  );
}

/** Loading: the chart's frame holds its place, so nothing jumps when the data arrives. */
export function ChartSkeleton({
  label,
  height = 220,
}: {
  label: string;
  height?: number;
}) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-3">
      <Skeleton className="h-3 w-40" />
      <Skeleton className="w-full rounded-xl" style={{ height }} />
    </div>
  );
}

/** Nothing to chart: says why, in words, in the chart's place. */
export function ChartEmpty({
  title,
  description,
  icon: Icon = ChartNoAxesColumnIcon,
  height = 220,
}: {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  height?: number;
}) {
  return (
    <div
      className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 text-center"
      style={{ minHeight: height }}
    >
      <Icon aria-hidden="true" className="size-6 text-muted-foreground" />
      <p className="text-sm font-medium">{title}</p>
      {description ? (
        <p className="max-w-64 text-xs text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}
