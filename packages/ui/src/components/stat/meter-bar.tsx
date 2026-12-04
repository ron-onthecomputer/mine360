import { Progress as ProgressPrimitive } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

export interface MeterMarker {
  value: number;
  /** e.g. "Low-fuel threshold 48 L". Shown in the legend under the bar and read by screen readers. */
  label: string;
}

export interface MeterBarProps {
  label: string;
  /** Server value in `unit`, or null when missing (then `missingText` is shown, never 0, INV-10). */
  value: number | null;
  min?: number;
  max: number;
  /** "L", "t", "%"… Always shown (MASTER.md v2 §3). */
  unit: string;
  format?: (n: number) => string;
  markers?: MeterMarker[];
  tone?: "default" | "success" | "warning" | "danger" | "info" | "neutral";
  missingText?: string;
  /** Right of the label, e.g. an EstimateBadge or "Refuel by ~11:40 · estimate". */
  extra?: ReactNode;
  showRange?: boolean;
  className?: string;
}

const TONE_FILL = {
  default: "bg-accent-lime",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  info: "bg-info",
  neutral: "bg-primary",
};

/**
 * A labelled, square progress bar with its value, range and optional markers (Ref 2 "Loading 65 %").
 * The fill width and marker positions are data-driven geometry, the one place inline style is used.
 */
export function MeterBar({ label, value, min = 0, max, unit, format = (n) => n.toLocaleString("en-ZW"), markers = [], tone = "default", missingText = "No data", extra, showRange = true, className }: MeterBarProps) {
  const span = max - min || 1;
  const pct = (n: number) => Math.min(100, Math.max(0, ((n - min) / span) * 100));
  const withUnit = (n: number) => `${format(n)} ${unit}`;
  const valueText = value === null ? missingText : `${withUnit(value)} of ${withUnit(max)}`;
  return (
    <div className={cn("flex flex-col gap-1.5", className)} data-slot="meter-bar">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <span className="flex flex-wrap items-center gap-2">
          {value === null ? <span className="text-sm text-muted-foreground">{missingText}</span> : <span className="tabular text-sm font-medium">{withUnit(value)}</span>}
          {extra}
        </span>
      </div>
      {value === null ? null : (
        <ProgressPrimitive.Root
          value={Math.min(max, Math.max(min, value)) - min}
          max={span}
          getValueLabel={() => valueText}
          aria-label={label}
          className="relative h-2 w-full overflow-visible bg-muted ring-1 ring-border ring-inset"
        >
          <ProgressPrimitive.Indicator className={cn("h-full transition-[width] duration-200 motion-reduce:transition-none", TONE_FILL[tone])} style={{ width: `${pct(value)}%` }} />
          {markers.map((m) => (
            <span key={m.label} aria-hidden="true" className="absolute -top-1 h-4 w-0.5 bg-foreground" style={{ left: `${pct(m.value)}%` }} />
          ))}
        </ProgressPrimitive.Root>
      )}
      {showRange && value !== null ? (
        <div className="tabular flex justify-between text-xs text-muted-foreground" aria-hidden="true">
          <span>{withUnit(min)}</span>
          <span>{withUnit(max)}</span>
        </div>
      ) : null}
      {markers.length > 0 && value !== null ? (
        <ul className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          {markers.map((m) => (
            <li key={m.label} className="flex items-center gap-1">
              <span aria-hidden="true" className="h-3 w-0.5 bg-foreground" />
              {m.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
