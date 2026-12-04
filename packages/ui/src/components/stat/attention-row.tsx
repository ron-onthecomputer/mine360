import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { SeverityBadge } from "../operations";

const SEVERITY = {
  critical: "border-l-destructive bg-danger-soft text-danger-soft-foreground",
  warning: "border-l-warning bg-warning-soft text-warning-soft-foreground",
  info: "border-l-info bg-info-soft text-info-soft-foreground",
};

export interface AttentionRowProps {
  severity: "critical" | "warning" | "info";
  /** Already formatted, e.g. "10:44". */
  time?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  /** Evidence link and actions (e.g. Acknowledge). */
  actions?: ReactNode;
  className?: string;
}

/**
 * One problem in a "Needs attention" list (SCP-01): square, a status bar on the left, a soft fill,
 * and the severity as a chip with its word, never colour alone.
 */
export function AttentionRow({ severity, time, title, detail, actions, className }: AttentionRowProps) {
  return (
    <li data-severity={severity} className={cn("flex flex-col gap-1.5 border-l-4 px-4 py-3", SEVERITY[severity], className)}>
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={severity} />
        {time ? <span className="tabular text-xs">{time}</span> : null}
      </div>
      <p className="font-medium">{title}</p>
      {detail ? <p className="text-sm">{detail}</p> : null}
      {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
    </li>
  );
}
