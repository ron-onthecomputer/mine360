import { formatHarare, formatMissing, formatQty, timeGap } from "@mine360/domain";
import { CorrectionDecisionBadge, formatCorrectionValue } from "@mine360/auth";
import type { Correction, DeploymentEvent } from "@mine360/schemas";
import { Button, panelClass, SourceBadge } from "@mine360/ui";
import { FilePenIcon } from "lucide-react";
import { departureSummary, EVENT_LABELS } from "../lib/lifecycle";

const SOURCE_WORD = { camera: "Camera", gps: "GPS", manual: "Manual", system: "System" } as const;

function sourceText(e: DeploymentEvent) {
  return e.source === "manual" && e.reported_by_name ? `Manual · by ${e.reported_by_name}` : SOURCE_WORD[e.source];
}

/** "Released 07:00 · Departed 07:18 (Camera) · gap 18 min", plus every other departure source. */
export function DepartureGap({ events }: { events: DeploymentEvent[] }) {
  const { released, departures } = departureSummary(events);
  if (!released) return null;
  const firstDeparture = departures[0];
  const gap = timeGap(released.occurred_at, firstDeparture?.occurred_at);
  return (
    <div className={panelClass("well", "flex flex-col gap-1 px-3 py-2 text-sm")}>
      <p className="font-semibold">
        Released {formatHarare(released.occurred_at)}
        {firstDeparture ? (
          <>
            {" · "}Departed {formatHarare(firstDeparture.occurred_at)} ({sourceText(firstDeparture)})
            {gap ? ` · gap ${gap.label}` : null}
          </>
        ) : (
          " · not departed yet"
        )}
      </p>
      {departures.length > 1 ? (
        <p className="text-muted-foreground">
          Also recorded: {departures.slice(1).map((d) => `${formatHarare(d.occurred_at)} (${sourceText(d)})`).join(", ")}
        </p>
      ) : null}
    </div>
  );
}

function measurementText(m: Record<string, unknown>): string {
  if (m.status === "measured" && typeof m.quantity === "number") {
    const qty = formatQty(m.quantity, typeof m.unit === "string" ? m.unit : "t") ?? "";
    return `Measured ${qty}${typeof m.method === "string" ? ` · ${m.method}` : ""}`;
  }
  return formatMissing(typeof m.reason_if_missing === "string" ? m.reason_if_missing : null);
}

/** Readable details from an event's payload (ids are left out). */
function details(e: DeploymentEvent): string[] {
  const p = e.payload;
  const out: string[] = [];
  // ADD-76: who handed over to whom; the original operator stays on the record.
  const name = (v: unknown) => (v && typeof v === "object" && "name" in v && typeof v.name === "string" ? v.name : null);
  if (e.kind === "operator_changed" && name(p.from) && name(p.to)) out.push(`${name(p.from)} handed over to ${name(p.to)}`);
  if (typeof p.litres === "number") out.push(formatQty(p.litres, "L") ?? "");
  if (typeof p.reason === "string") out.push(`Reason: ${p.reason}`);
  if (typeof p.engine_running === "boolean") out.push(p.engine_running ? "Engine still running" : "Engine switched off");
  if (typeof p.note === "string" && p.note) out.push(`Note: ${p.note}`);
  if (typeof p.geofence === "string") out.push(`Geofence: ${p.geofence}`);
  if (p.measurement && typeof p.measurement === "object") out.push(measurementText(p.measurement as Record<string, unknown>));
  return out.filter(Boolean);
}

/**
 * Every event in time order, each with its own time and source (INV-01, INV-02). A record entered
 * well after the event shows when it was recorded. Corrections sit beside the original time and
 * never replace it (INV-21).
 */
export function Timeline({
  events,
  corrections = [],
  onCorrect,
}: {
  events: DeploymentEvent[];
  corrections?: Correction[];
  /** Offered on manual times only: camera and GPS times are evidence, reviewed elsewhere. */
  onCorrect?: (event: DeploymentEvent) => void;
}) {
  return (
    <ol aria-label="Timeline" className="relative flex flex-col gap-3 border-l-2 border-input pl-4">
      {events.map((e) => {
        const late = Date.parse(e.recorded_at) - Date.parse(e.occurred_at) > 10 * 60_000;
        return (
          <li key={e.id} className="relative flex flex-col gap-1">
            <span aria-hidden="true" className="absolute top-1.5 -left-5.5 size-3 border-2 border-background bg-foreground" />
            <div className="flex flex-wrap items-center gap-2">
              <time dateTime={e.occurred_at} className="tabular font-semibold">
                {formatHarare(e.occurred_at)}
              </time>
              <span className="font-semibold">{EVENT_LABELS[e.kind]}</span>
              <SourceBadge source={e.source} reportedByName={e.reported_by_name} />
            </div>
            {details(e).map((d) => (
              <p key={d} className="text-sm">
                {d}
              </p>
            ))}
            {late ? <p className="text-xs text-muted-foreground">Recorded at {formatHarare(e.recorded_at)}</p> : null}
            {corrections
              .filter((c) => c.target_type === "deployment_event" && c.target_id === e.id)
              .map((c) => (
                <p key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span>
                    Correction to <span className="tabular font-semibold">{formatCorrectionValue(c.new_value)}</span> asked by {c.requested_by_name}
                    {c.decided_by_name ? ` · decided by ${c.decided_by_name}` : ""}
                  </span>
                  <CorrectionDecisionBadge decision={c.decision} />
                </p>
              ))}
            {onCorrect && e.source === "manual" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11 self-start"
                aria-label={`Correct time of ${EVENT_LABELS[e.kind]}`}
                onClick={() => onCorrect(e)}
              >
                <FilePenIcon aria-hidden="true" />
                Correct time
              </Button>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
