import { formatHarare } from "@mine360/domain";
import type { DeploymentEvent } from "@mine360/schemas";
import { SourceBadge } from "@mine360/ui";

/** One recorded time (or several, e.g. departure by camera and by hand), each with its source (INV-02). */
export function TimeCell({ events, empty = "—" }: { events: readonly (DeploymentEvent | null | undefined)[]; empty?: string }) {
  const present = events.filter((e): e is DeploymentEvent => Boolean(e));
  if (present.length === 0) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span className="flex flex-col gap-1">
      {present.map((e) => (
        <span key={e.id} className="flex flex-wrap items-center gap-1">
          <span className="font-medium tabular-nums">{formatHarare(e.occurred_at, "time")}</span>
          <SourceBadge source={e.source} reportedByName={e.reported_by_name} />
        </span>
      ))}
    </span>
  );
}
