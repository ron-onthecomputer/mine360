import { TriangleAlertIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

/**
 * Big-figure tiles (MASTER.md v2 §4.5): a small label above a large figure with a smaller unit,
 * then its badges. Figures are server values, already formatted with their unit; a missing figure
 * shows its reason, never 0 (INV-10).
 */

/** A big figure, kept as one text node ("520 t") so it reads and matches as a whole. */
export function Figure({ value, size = "default", className }: { value: ReactNode; size?: "default" | "lg"; className?: string }) {
  return <p className={cn("tabular leading-none font-normal tracking-tight", size === "lg" ? "text-4xl" : "text-3xl touch:text-4xl", className)}>{value}</p>;
}

export interface StatComparison {
  /** e.g. "of expected". Rendered as "{value} {label} {reference}". */
  label: string;
  value: ReactNode | null | undefined;
  reference: ReactNode | null | undefined;
}

export interface StatCardProps {
  label: string;
  /** Already formatted with its unit (formatQty / formatMoney), or null when missing. */
  value: ReactNode | null;
  /** Shown when value is null, e.g. "Not measured — …" (INV-10). Never 0. */
  missingText?: string;
  /** Badges such as EstimateBadge or SourceBadge. */
  badge?: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  /**
   * A comparison line, rendered only when the server returned BOTH values (no invented trends,
   * MASTER.md v2 §9), e.g. "520 t of 576 t expected".
   */
  comparison?: StatComparison;
  /** Emphasise a problem (e.g. unexplained cash > 0, INV-17); `toneLabel` adds the word. */
  tone?: "default" | "warning" | "danger";
  toneLabel?: string;
  size?: "default" | "lg";
  className?: string;
}

const TONE = {
  default: "bg-card ring-border",
  warning: "bg-warning-soft text-warning-soft-foreground ring-warning/50",
  danger: "bg-danger-soft text-danger-soft-foreground ring-destructive/50",
};

export function StatCard({ label, value, missingText = "No data", badge, hint, icon: Icon, comparison, tone = "default", toneLabel, size, className }: StatCardProps) {
  const hasComparison = comparison && comparison.value !== null && comparison.value !== undefined && comparison.reference !== null && comparison.reference !== undefined;
  return (
    <section aria-label={label} data-tone={tone === "default" ? undefined : tone} className={cn("flex flex-col gap-3 rounded-2xl p-5 text-card-foreground shadow-card ring-1 touch:p-4", TONE[tone], className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className={cn("text-xs font-medium", tone === "default" && "text-muted-foreground")}>{label}</h3>
        {Icon ? <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /> : null}
      </div>
      {value === null || value === undefined ? <p className="text-sm text-muted-foreground">{missingText}</p> : <Figure value={value} size={size} />}
      {badge ? <div className="flex flex-wrap gap-1">{badge}</div> : null}
      {hasComparison ? (
        <p className="text-sm text-muted-foreground" data-slot="stat-comparison">
          <span className="tabular font-medium text-foreground">{comparison.value}</span> {comparison.label} <span className="tabular">{comparison.reference}</span>
        </p>
      ) : null}
      {tone !== "default" && toneLabel ? (
        <p className="flex items-center gap-1 text-sm font-semibold">
          <TriangleAlertIcon aria-hidden="true" className="size-4" />
          {toneLabel}
        </p>
      ) : null}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </section>
  );
}

