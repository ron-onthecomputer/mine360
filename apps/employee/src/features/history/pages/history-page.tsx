import { formatHarare } from "@mine360/domain";
import type { ClockEvent, Deployment } from "@mine360/schemas";
import { Badge, EmptyState, ErrorState, PageHeader, panelClass, Skeleton, SourceBadge, StatusBadge } from "@mine360/ui";
import { HistoryIcon, LogInIcon, LogOutIcon, MapPinIcon, MapPinOffIcon } from "lucide-react";
import { harareDateOf, useMyDay } from "../../shared/hooks/use-my-day";

const DAYS = 14;

interface Day {
  date: string;
  clock: ClockEvent[];
  work: Deployment[];
}

function groupByDay(clock: readonly ClockEvent[], work: readonly Deployment[], fromDate: string): Day[] {
  const days = new Map<string, Day>();
  const day = (date: string) => {
    let d = days.get(date);
    if (!d) {
      d = { date, clock: [], work: [] };
      days.set(date, d);
    }
    return d;
  };
  for (const e of clock) day(harareDateOf(e.occurred_at)).clock.push(e);
  for (const w of work) {
    const date = harareDateOf(w.planned_start_at);
    if (date >= fromDate) day(date).work.push(w);
  }
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
}

function ClockRow({ event }: { event: ClockEvent }) {
  const Icon = event.kind === "in" ? LogInIcon : LogOutIcon;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <span className="flex items-center gap-2">
        <Icon aria-hidden="true" className="size-5" />
        <span className="font-medium">{event.kind === "in" ? "Clocked in" : "Clocked out"}</span>
        <span className="tabular-nums">{formatHarare(event.occurred_at, "time")}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {event.method === "supervisor" ? (
          // ADD-40: my manager clocked me in; no location is recorded (INV-02: Manual, by them).
          <SourceBadge source="manual" reportedByName={event.recorded_by_name ?? undefined} />
        ) : (
          <>
            {event.inside_site ? (
              <Badge variant="outline">
                <MapPinIcon aria-hidden="true" />
                Inside site
              </Badge>
            ) : (
              <Badge variant="warning">
                <MapPinOffIcon aria-hidden="true" />
                Outside site
              </Badge>
            )}
            <span className="text-xs text-muted-foreground">
              {event.accuracy_m === null ? "" : `±${Math.round(event.accuracy_m)} m · `}your phone
            </span>
          </>
        )}
      </span>
    </li>
  );
}

/** My shifts (days I worked a machine) and my clock-ins and clock-outs, newest day first. */
export function HistoryPage() {
  const { clock, clockEvents, deployments, fromDate } = useMyDay(DAYS);
  const days = groupByDay(clockEvents, deployments.data?.items ?? [], fromDate);
  const pending = clock.isPending || deployments.isPending;
  const error = clock.error ?? deployments.error;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="History" description={`Your shifts and clock-ins for the last ${DAYS} days.`} />
      {pending ? (
        <Skeleton className="h-64 w-full" aria-label="Loading your history" />
      ) : error ? (
        <ErrorState
          message={error.message}
          onRetry={() => {
            void clock.refetch();
            void deployments.refetch();
          }}
        />
      ) : days.length === 0 ? (
        <EmptyState icon={HistoryIcon} title={`Nothing recorded in the last ${DAYS} days`} />
      ) : (
        <ol className="flex flex-col gap-6" aria-label="Days">
          {days.map((d) => (
            <li key={d.date}>
              <section aria-labelledby={`day-${d.date}`} className={panelClass("card", "flex flex-col gap-2")}>
                <h2 id={`day-${d.date}`} className="text-base font-medium">
                  {formatHarare(`${d.date}T10:00:00Z`, "weekday-date")}
                </h2>
                {d.work.length > 0 ? (
                  <ul aria-label="Machines" className="flex flex-col gap-2">
                    {d.work.map((w) => (
                      <li key={w.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <span className="font-mono font-semibold">{w.primary_equipment.code}</span>
                          <span className="text-sm text-muted-foreground">
                            {" "}
                            · planned {formatHarare(w.planned_start_at, "time")}–{formatHarare(w.planned_finish_at, "time")}
                          </span>
                        </span>
                        <StatusBadge status={w.status} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No machine that day.</p>
                )}
                {d.clock.length > 0 ? (
                  <ul aria-label="Clock-ins and clock-outs" className="divide-y divide-border border-t">
                    {d.clock.map((e) => (
                      <ClockRow key={e.id} event={e} />
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No clock-in that day.</p>
                )}
              </section>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
