import { useDeploymentTimeline } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import type { DeploymentEvent } from "@mine360/schemas";
import { panelClass, Skeleton, SourceBadge } from "@mine360/ui";

const LABELS: Record<DeploymentEvent["kind"], string> = {
  released: "Released",
  departed: "Departed",
  work_started: "Work started",
  paused: "Paused",
  resumed: "Resumed",
  fuel_added: "Fuel added",
  finished: "Finished",
  returned: "Returned",
  cancelled: "Cancelled",
  operator_changed: "Operator changed",
};

/**
 * Each recorded time on its own row with its source (INV-01, INV-02): released, departed, work
 * started, finished and returned are never merged, and a departure seen by camera and entered by
 * hand shows both.
 */
export function DeploymentTimes({ deploymentId }: { deploymentId: string }) {
  const timeline = useDeploymentTimeline(deploymentId);
  if (timeline.isPending) return <Skeleton className="h-20 w-full" aria-label="Loading the times" />;
  if (timeline.error) return <p className="text-sm text-muted-foreground">The times could not be loaded.</p>;
  const events = [...timeline.data].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  if (events.length === 0) return <p className="text-sm text-muted-foreground">No times recorded yet.</p>;
  return (
    <ol aria-label="Recorded times" className={panelClass("list", "flex flex-col")}>
      {events.map((e) => (
        <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <span className="flex items-baseline gap-2">
            <span className="w-28 font-medium">{LABELS[e.kind]}</span>
            <span className="tabular-nums">{formatHarare(e.occurred_at)}</span>
          </span>
          <SourceBadge source={e.source} reportedByName={e.reported_by_name} />
        </li>
      ))}
    </ol>
  );
}
