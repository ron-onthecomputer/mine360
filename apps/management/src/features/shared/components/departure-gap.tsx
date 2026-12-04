import { deploymentTimes, formatHarare, timeGap } from "@mine360/domain";
import type { DeploymentEvent } from "@mine360/schemas";
import { SourceBadge } from "@mine360/ui";

/**
 * Released → departed, with the gap. Each departure record keeps its own source badge (INV-02);
 * the two times are never merged (INV-01).
 */
export function DepartureGap({ events }: { events: readonly DeploymentEvent[] }) {
  const { released, departures } = deploymentTimes(events);
  if (!released) return <span className="text-muted-foreground">Not released</span>;
  const first = departures[0];
  const gap = timeGap(released.occurred_at, first?.occurred_at);
  return (
    <span className="flex flex-col gap-1">
      <span className="tabular-nums">
        Released {formatHarare(released.occurred_at, "time")}
        {first ? (
          <>
            {" → "}departed {formatHarare(first.occurred_at, "time")}
            {gap ? <span className="font-semibold"> · gap {gap.label}</span> : null}
          </>
        ) : (
          <span className="text-muted-foreground"> · not departed yet</span>
        )}
      </span>
      {departures.length > 0 ? (
        <span className="flex flex-wrap gap-1">
          {departures.map((d) => (
            <span key={d.id} className="inline-flex items-center gap-1 text-xs tabular-nums">
              {formatHarare(d.occurred_at, "time")}
              <SourceBadge source={d.source} reportedByName={d.reported_by_name} />
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}
