import { useDeployments, useEquipmentList, useShifts } from "@mine360/api-client";
import { formatHarare, harareLocalToIso, shiftOnDate } from "@mine360/domain";
import { Badge, cn, EmptyState, ErrorState, panelClass, Skeleton, StatusBadge } from "@mine360/ui";
import { CalendarXIcon, TriangleAlertIcon } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";
import { DayPicker } from "../../shared/components/day-picker";
import { useDayParam } from "../../shared/hooks/use-day-param";
import { addDays } from "../../shared/lib/dates";
import { allocationRows } from "../lib/allocation-bars";

const HOURS = [0, 3, 6, 9, 12, 15, 18, 21, 24];

const BAR_TONE: Record<string, string> = {
  released: "border-info bg-info-soft text-info-soft-foreground",
  departed: "border-info bg-info-soft text-info-soft-foreground",
  working: "border-success bg-success-soft text-success-soft-foreground",
  paused: "border-warning bg-warning-soft text-warning-soft-foreground",
  finished: "border-input bg-muted text-foreground",
  returned: "border-input bg-muted text-foreground",
};

/** Each machine's bookings for one day as horizontal bars (planned start → planned finish). */
export function AllocationsPage() {
  const [date, setDate] = useDayParam();
  const shifts = useShifts({ from: date, to: addDays(date, 1) });
  const shift = shiftOnDate(shifts.data?.items ?? [], date);
  const deployments = useDeployments(shift ? { shift_id: shift.id, limit: 200 } : undefined, { enabled: shift !== null });
  const equipment = useEquipmentList({ limit: 200 });
  const dayStart = Date.parse(harareLocalToIso(`${date}T00:00`));
  const rows = useMemo(
    () => allocationRows(equipment.data?.items ?? [], deployments.data?.items ?? [], dayStart),
    [equipment.data, deployments.data, dayStart],
  );
  const pending = equipment.isPending || shifts.isPending || (shift !== null && deployments.isPending);
  const error = equipment.error ?? shifts.error ?? deployments.error;

  return (
    <div className="flex flex-col gap-4">
      <DayPicker date={date} onChange={setDate} />
      <p className="text-sm text-muted-foreground">
        Bars show each booking from planned start to planned finish (Africa/Harare). Actual times are in Shift work.
      </p>
      {pending ? (
        <Skeleton className="h-72 w-full" aria-label="Loading allocations" />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void equipment.refetch()} />
      ) : !shift ? (
        <EmptyState icon={CalendarXIcon} title="No shift planned for this day" />
      ) : (
        <div className={panelClass("list", "overflow-x-auto divide-y-0")}>
          <div className="min-w-3xl">
            <div className="grid grid-cols-row-head border-b bg-muted text-xs text-muted-foreground" aria-hidden="true">
              <span className="px-3 py-2 font-semibold">Machine</span>
              <div className="relative h-8">
                {HOURS.map((h) => (
                  <span key={h} className="absolute top-2 -translate-x-1/2 tabular-nums" style={{ left: `${(h / 24) * 100}%` }}>
                    {String(h).padStart(2, "0")}:00
                  </span>
                ))}
              </div>
            </div>
            <ul aria-label={`Bookings on ${formatHarare(`${date}T10:00:00Z`, "date")}`}>
              {rows.map((row) => (
                <li key={row.equipment.id} className="grid grid-cols-row-head border-b last:border-b-0">
                  <span className="flex flex-col justify-center gap-1 px-3 py-2">
                    <span className="font-mono font-semibold">{row.equipment.code}</span>
                    {row.overlap ? (
                      <Badge variant="destructive">
                        <TriangleAlertIcon aria-hidden="true" />
                        Double booked
                      </Badge>
                    ) : null}
                  </span>
                  <div className="relative min-h-14">
                    {HOURS.slice(1, -1).map((h) => (
                      <span key={h} aria-hidden="true" className="absolute inset-y-0 border-l border-dashed border-border" style={{ left: `${(h / 24) * 100}%` }} />
                    ))}
                    {row.bars.length === 0 ? <span className="absolute inset-y-0 left-3 flex items-center text-xs text-muted-foreground">Not booked</span> : null}
                    <ul aria-label={`${row.equipment.code} bookings`}>
                      {row.bars.map((bar) => {
                        const d = bar.deployment;
                        const roleText = bar.role === "primary" ? "main machine" : `support (${bar.role})`;
                        const time = `${formatHarare(d.planned_start_at, "time")}–${formatHarare(d.planned_finish_at, "time")}`;
                        return (
                          <li
                            key={d.id}
                            className={cn(
                              "absolute top-2 bottom-2 flex items-center gap-1 overflow-hidden rounded-md border-2 px-1.5 text-xs font-medium whitespace-nowrap",
                              BAR_TONE[d.status] ?? "border-input bg-muted",
                              bar.role !== "primary" && "border-dashed",
                            )}
                            style={{ left: `${bar.leftPct}%`, width: `${bar.widthPct}%` }}
                            title={`${d.primary_equipment.code} deployment, ${roleText}, planned ${time}`}
                          >
                            <Link to={`/equipment/shift-work?date=${date}&deployment=${d.id}`} className="truncate underline-offset-2 hover:underline">
                              <span className="sr-only">
                                {d.primary_equipment.code} deployment, {roleText}, planned {time}, {d.status},{" "}
                              </span>
                              <span aria-hidden="true">
                                {bar.role === "primary" ? d.primary_equipment.code : `${bar.role} for ${d.primary_equipment.code}`} · {time}
                              </span>
                            </Link>
                            {/* Short bars keep their label; the status is still in Shift work. */}
                            {bar.widthPct >= 16 ? <StatusBadge status={d.status} className="ml-auto" /> : null}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
