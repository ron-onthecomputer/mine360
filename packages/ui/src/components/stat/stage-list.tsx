import { CheckIcon, CircleDashedIcon, CircleDotIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

export interface Stage {
  key: string;
  label: string;
  /** The stage's figure with its unit, e.g. "520 t" or "$180.00". */
  quantity?: ReactNode;
  /** Method, who confirmed it, when. */
  detail?: ReactNode;
  badge?: ReactNode;
  status?: "done" | "current" | "pending";
}

const STATUS = {
  done: { icon: CheckIcon, word: "Done", className: "bg-primary text-primary-foreground" },
  current: { icon: CircleDotIcon, word: "Current", className: "bg-accent-lime text-accent-lime-foreground" },
  pending: { icon: CircleDashedIcon, word: "Not yet", className: "bg-muted text-muted-foreground ring-1 ring-border ring-inset" },
};

/**
 * Stages in order, each on its own row joined by a line: the production funnel (INV-16: each
 * material stage separately) and the cash states (INV-17: request, approval, release, receipt,
 * verification, returned balance). Stages are never merged or summed.
 */
export function StageList({ stages, label, className }: { stages: Stage[]; label: string; className?: string }) {
  return (
    <ol aria-label={label} className={cn("flex flex-col", className)}>
      {stages.map((stage, i) => {
        const look = STATUS[stage.status ?? "done"];
        const last = i === stages.length - 1;
        return (
          <li key={stage.key} className="relative flex gap-3 pb-4 last:pb-0" data-status={stage.status ?? "done"}>
            {last ? null : <span aria-hidden="true" className="absolute top-7 bottom-0 left-3 w-px bg-border" />}
            <span className={cn("relative flex size-6 shrink-0 items-center justify-center", look.className)}>
              <look.icon aria-hidden="true" className="size-3.5" />
              <span className="sr-only">{look.word}</span>
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-sm font-medium">{stage.label}</span>
                {stage.quantity !== undefined ? <span className="tabular text-sm font-medium">{stage.quantity}</span> : null}
              </div>
              {stage.badge ? <div className="flex flex-wrap gap-1">{stage.badge}</div> : null}
              {stage.detail ? <div className="text-xs text-muted-foreground">{stage.detail}</div> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
