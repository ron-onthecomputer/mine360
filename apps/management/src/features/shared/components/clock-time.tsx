import { formatHarare } from "@mine360/domain";
import type { ClockEvent } from "@mine360/schemas";
import { Badge, SourceBadge } from "@mine360/ui";
import { MapPinOffIcon, SmartphoneIcon } from "lucide-react";

/**
 * A clock-in or clock-out time with its source (INV-02). A Site manager's clock-in is Manual (by
 * <name>) with no location (ADD-40); a worker's own phone clock-in shows where it was made, and an
 * outside-the-site one says so in words, not colour alone.
 */
export function ClockTime({ event, empty }: { event: ClockEvent | null | undefined; empty: string }) {
  if (!event) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <time dateTime={event.occurred_at} className="tabular font-semibold">
        {formatHarare(event.occurred_at, "time")}
      </time>
      {event.method === "supervisor" ? (
        <SourceBadge source="manual" reportedByName={event.recorded_by_name ?? undefined} />
      ) : (
        <Badge variant="outline">
          <SmartphoneIcon aria-hidden="true" />
          Own phone
        </Badge>
      )}
      {event.inside_site === false ? (
        <span className="inline-flex items-center gap-1 text-sm font-semibold">
          <MapPinOffIcon aria-hidden="true" className="size-4" />
          Outside the site{event.accuracy_m === null ? "" : ` (±${Math.round(event.accuracy_m)} m)`}
        </span>
      ) : null}
    </span>
  );
}
