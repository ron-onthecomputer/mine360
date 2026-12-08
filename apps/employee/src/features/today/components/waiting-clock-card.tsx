import { formatHarare } from "@mine360/domain";
import type { ClockEvent } from "@mine360/schemas";
import { Card, CardContent, SourceBadge } from "@mine360/ui";
import { HourglassIcon, LogInIcon, LogOutIcon } from "lucide-react";

/**
 * ADD-40: the Site manager clocks workers in and out, so Today has no clock button. It says what
 * the worker is waiting for, or when the manager clocked them in or out (Manual, by <name>, INV-02).
 */
export function WaitingClockCard({ events, loading }: { events: readonly ClockEvent[]; loading: boolean }) {
  const last = events.at(-1) ?? null;
  const Icon = !last ? HourglassIcon : last.kind === "in" ? LogInIcon : LogOutIcon;
  return (
    <Card>
      <CardContent aria-live="polite" className="flex items-start gap-3">
        <Icon aria-hidden="true" className="mt-0.5 size-6 shrink-0" />
        {loading ? (
          <p className="text-muted-foreground">Checking your clock-ins…</p>
        ) : !last ? (
          <div className="flex flex-col gap-1">
            <p className="text-lg font-semibold">Waiting to be clocked in by your manager</p>
            <p className="text-muted-foreground">Your Site manager clocks you in when you arrive on site.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <p className="flex flex-wrap items-center gap-2 text-lg font-semibold">
              {last.kind === "in" ? "Clocked in" : "Clocked out"} at{" "}
              <time dateTime={last.occurred_at} className="tabular-nums">
                {formatHarare(last.occurred_at, "time")}
              </time>
              {last.method === "supervisor" ? <SourceBadge source="manual" reportedByName={last.recorded_by_name ?? undefined} /> : null}
            </p>
            <p className="text-muted-foreground">
              {last.kind === "in" ? "Your manager clocks you out at the end of the shift." : "You are clocked out for today."}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
