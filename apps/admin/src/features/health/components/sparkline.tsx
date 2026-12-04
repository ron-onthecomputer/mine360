import { Line, LineChart, YAxis } from "recharts";

export interface SparklineProps {
  /** Readings oldest first. */
  values: number[];
  /** Spoken summary, e.g. "API p95 this session". */
  label: string;
  /** Formats the latest reading for the summary, with its unit. */
  format: (value: number) => string;
}

/**
 * A small trend line of this session's readings. The chart is decorative; the summary text
 * (readings, lowest, highest) carries the same information for screen readers.
 */
export function Sparkline({ values, label, format }: SparklineProps) {
  if (values.length < 2) {
    return <p className="text-xs text-muted-foreground">Trend appears after the next refresh.</p>;
  }
  const data = values.map((v, i) => ({ i, v }));
  const summary = `${label}: ${values.length} readings this session, lowest ${format(Math.min(...values))}, highest ${format(Math.max(...values))}`;
  return (
    <figure className="flex flex-col gap-1">
      <div aria-hidden="true">
        <LineChart width={160} height={36} data={data} margin={{ top: 4, right: 2, bottom: 4, left: 2 }}>
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Line type="monotone" dataKey="v" stroke="var(--chart-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </div>
      <figcaption className="text-xs text-muted-foreground">{summary}</figcaption>
    </figure>
  );
}
