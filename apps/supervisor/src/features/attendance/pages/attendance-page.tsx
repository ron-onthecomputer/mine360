import { problemMessage, useAttendance } from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import type { Attendance } from "@mine360/schemas";
import { EmptyState, ErrorState, PageHeader, panelClass, Skeleton } from "@mine360/ui";
import { CalendarXIcon } from "lucide-react";
import { useTodayShift } from "../../shared/use-today-shift";
import { AttendanceCard } from "../components/attendance-card";

/** Not-marked first, then anyone with a mismatch, then by name. */
function order(a: Attendance, b: Attendance): number {
  const rank = (r: Attendance) => (r.status === null ? 0 : r.mismatch ? 1 : 2);
  return rank(a) - rank(b) || a.employee.name.localeCompare(b.employee.name);
}

function Summary({ rows }: { rows: Attendance[] }) {
  const count = (pred: (r: Attendance) => boolean) => rows.filter(pred).length;
  const items: [string, number][] = [
    ["Not marked", count((r) => r.status === null)],
    ["Present", count((r) => r.status === "present")],
    ["Late", count((r) => r.status === "late")],
    ["Absent", count((r) => r.status === "absent")],
    ["Leave", count((r) => r.status === "leave")],
    ["Flags", count((r) => Boolean(r.mismatch))],
  ];
  return (
    <dl aria-label="Attendance summary" className="grid grid-cols-3 gap-2 sm:grid-cols-6">
      {items.map(([label, value]) => (
        <div key={label} className={panelClass("well", "px-3 py-2")}>
          <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
          <dd className="tabular text-lg font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AttendancePage() {
  const { shift, today, isPending, error, refetch } = useTodayShift();
  const attendance = useAttendance(shift?.id ?? "", { limit: 200 }, { enabled: Boolean(shift) });
  const canMark = usePermission("attendance.mark");
  const dateLabel = formatHarare(`${today}T12:00:00Z`, "weekday-date");
  const failed = error ?? attendance.error;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Attendance" description={`${dateLabel} · your crew`} />
      {isPending || (shift && attendance.isPending) ? (
        <Skeleton className="h-48 w-full" />
      ) : failed ? (
        <ErrorState
          title={problemMessage(failed).title}
          message={problemMessage(failed).detail}
          onRetry={() => void (error ? refetch() : attendance.refetch())}
        />
      ) : !shift ? (
        <EmptyState icon={CalendarXIcon} title="No shift planned for today" description="Attendance is marked against a shift." />
      ) : (attendance.data?.items.length ?? 0) === 0 ? (
        <EmptyState title="No crew in your sections" />
      ) : (
        <>
          <Summary rows={attendance.data?.items ?? []} />
          <ul className="flex flex-col gap-3">
            {[...(attendance.data?.items ?? [])].sort(order).map((row) => (
              <li key={row.employee.id}>
                <AttendanceCard row={row} canMark={canMark} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
