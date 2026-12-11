import { formatQty, shiftLabel } from "@mine360/domain";
import type { DashboardSummary, Shift } from "@mine360/schemas";
import { CountStat, EvidenceLink, MachineStateBadge, SectionCard } from "@mine360/ui";
import { CalendarDaysIcon, ClipboardCheckIcon, PackageSearchIcon, TruckIcon } from "lucide-react";
import { Link } from "react-router";
import { WeatherCard } from "./weather-card";

/** A deployed machine opens its shift work (times, sources, figures, evidence); others its register entry. */
function machineHref(m: DashboardSummary["machines"]["items"][number]): string {
  return m.deployment_id ? `/equipment/shift-work?deployment=${encodeURIComponent(m.deployment_id)}` : `/equipment/register?machine=${encodeURIComponent(m.equipment_id)}`;
}

export interface ReadinessProps {
  summary: DashboardSummary;
  /** Today's shifts; undefined while loading. */
  shifts: readonly Shift[] | undefined;
  dateLabel: string;
  /** Today (YYYY-MM-DD), for the weather assessment. */
  date: string;
}

/**
 * Step 1, Today's readiness (ADD-82): the date and shifts, weather, who is missing, which machines
 * can work, and what today's work is short of. Figures come from the server; each opens its list.
 */
export function Readiness({ summary, shifts, dateLabel, date }: ReadinessProps) {
  const { attendance, machines, fuel } = summary;
  const exceptions = machines.items.filter((m) => m.state === "delayed" || m.state === "broken" || m.state === "stale");
  const lowFuel = fuel.rows.filter((r) => r.low);
  const missingPeople = attendance.absent + attendance.unmarked;
  const shortages = lowFuel.length + fuel.requests_waiting;

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
      <SectionCard title="Date and shifts" icon={CalendarDaysIcon} as="h3" footer={<EvidenceLink to="/shift">Shift board</EvidenceLink>}>
        <p className="font-semibold">{dateLabel}</p>
        {shifts === undefined ? (
          <p className="text-sm text-muted-foreground">Loading shifts…</p>
        ) : shifts.length === 0 ? (
          <p className="text-sm">
            No shift planned for today.{" "}
            <Link to="/shift/plan" className="font-medium underline underline-offset-4">
              Plan a shift
            </Link>
          </p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {shifts.map((s) => (
              <li key={s.id}>{shiftLabel(s)}</li>
            ))}
          </ul>
        )}
      </SectionCard>

      <WeatherCard date={date} shiftId={shifts?.[0]?.id} />

      <SectionCard
        title="People"
        icon={ClipboardCheckIcon}
        as="h3"
        tone={missingPeople > 0 ? "warning" : "default"}
        footer={<EvidenceLink to="/shift/attendance">Attendance</EvidenceLink>}
      >
        <dl className="grid grid-cols-3 gap-3">
          <CountStat label="Expected" value={attendance.expected} />
          <CountStat label="Present" value={attendance.present} />
          <CountStat label="Late" value={attendance.late} warn={attendance.late > 0} />
          <CountStat label="Absent" value={attendance.absent} warn={attendance.absent > 0} />
          <CountStat label="On leave" value={attendance.leave} />
          <CountStat label="Not marked" value={attendance.unmarked} warn={attendance.unmarked > 0} />
        </dl>
      </SectionCard>

      <SectionCard
        title="Machines"
        icon={TruckIcon}
        as="h3"
        tone={exceptions.some((m) => m.state === "broken") ? "warning" : "default"}
        footer={<EvidenceLink to="/equipment/allocations">Allocations</EvidenceLink>}
      >
        <dl className="grid grid-cols-2 gap-3">
          <CountStat label="Working" value={machines.counts.working ?? 0} />
          <CountStat label="Travelling" value={machines.counts.travelling ?? 0} />
          <CountStat label="Idle" value={machines.counts.idle ?? 0} />
          <CountStat label="Off" value={machines.counts.off ?? 0} />
        </dl>
        {exceptions.length > 0 ? (
          <ul aria-label="Machines needing attention" className="flex flex-col gap-1 border-t pt-2 text-sm">
            {exceptions.slice(0, 4).map((m) => (
              <li key={m.equipment_id} className="flex items-center justify-between gap-2" title={m.reason ?? undefined}>
                <Link to={machineHref(m)} className="shrink-0 font-mono font-semibold whitespace-nowrap underline underline-offset-4">
                  {m.code}
                </Link>
                <MachineStateBadge state={m.state} />
              </li>
            ))}
            {exceptions.length > 4 ? <li className="text-xs text-muted-foreground">and {exceptions.length - 4} more</li> : null}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">All machines fine.</p>
        )}
      </SectionCard>

      <SectionCard
        title="Short of"
        icon={PackageSearchIcon}
        as="h3"
        tone={lowFuel.length > 0 ? "danger" : shortages > 0 ? "warning" : "default"}
        footer={<EvidenceLink to="/fuel/machines">Fuel by machine</EvidenceLink>}
      >
        {shortages === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing short.</p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {lowFuel.map((r) => (
              <li key={r.deployment_id}>
                <span className="font-mono font-semibold">{r.equipment_code}</span> near its low-fuel threshold: about {formatQty(r.remaining_l.value, "L") ?? "unknown"} left (estimate)
              </li>
            ))}
            {fuel.requests_waiting > 0 ? (
              <li>
                <Link to="/fuel/requests" className="font-medium underline underline-offset-4">
                  {fuel.requests_waiting} fuel {fuel.requests_waiting === 1 ? "request" : "requests"} waiting
                </Link>
              </li>
            ) : null}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}
