import { problemMessage, useAttendance, useDeployments } from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import type { Attendance } from "@mine360/schemas";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  Skeleton,
  toast,
} from "@mine360/ui";
import { CalendarXIcon, UsersIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTodayShift } from "../../shared/hooks/use-today-shift";
import { AttendanceEditor } from "../components/attendance-editor";
import { AttendanceTable } from "../components/attendance-table";
import { ClockAllDialog, ClockDialog } from "../components/clock-dialogs";
import { nextClockKind } from "../lib/attendance";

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

type Open = { kind: "clock"; row: Attendance } | { kind: "mark"; row: Attendance } | { kind: "all" } | null;

/**
 * Shift › Attendance (ADD-40, ADD-41): the crew as a table. The Site manager clocks workers in and
 * out (Manual, by them; clocking in marks present or late) and marks absent / leave with a reason.
 * Every write needs the server (INV-23).
 */
export function AttendancePage() {
  const { shift, today, isPending, error, refetch } = useTodayShift();
  const attendance = useAttendance(shift?.id ?? "", { limit: 200 }, { enabled: Boolean(shift) });
  const deployments = useDeployments({ shift_id: shift?.id, limit: 200 }, { enabled: Boolean(shift) });
  const canMark = usePermission("attendance.mark");
  const [open, setOpen] = useState<Open>(null);
  const dateLabel = formatHarare(`${today}T12:00:00Z`, "weekday-date");
  const failed = error ?? attendance.error;
  const rows = useMemo(() => attendance.data?.items ?? [], [attendance.data]);

  // Role / machine: the machines each operator was released with on this shift.
  const machines = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const d of deployments.data?.items ?? []) {
      if (d.status === "cancelled") continue;
      const codes = map.get(d.operator.id) ?? [];
      if (!codes.includes(d.primary_equipment.code)) map.set(d.operator.id, [...codes, d.primary_equipment.code]);
    }
    return map;
  }, [deployments.data]);

  // "Mark all present" covers whoever is neither marked nor clocked in yet.
  const waiting = rows.filter((r) => r.status === null && !r.clock_in);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Attendance"
        description={`${dateLabel} · you clock the crew in and out`}
        actions={
          canMark && shift && waiting.length > 0 ? (
            <NeedsConnectionButton onClick={() => setOpen({ kind: "all" })}>
              <UsersIcon aria-hidden="true" />
              Mark all present ({waiting.length})
            </NeedsConnectionButton>
          ) : null
        }
      />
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
      ) : rows.length === 0 ? (
        <EmptyState title="No crew on this shift" />
      ) : (
        <>
          <Summary rows={rows} />
          <AttendanceTable
            rows={rows}
            machines={machines}
            canMark={canMark}
            onClock={(row) => setOpen({ kind: "clock", row })}
            onMark={(row) => setOpen({ kind: "mark", row })}
          />
        </>
      )}

      {open?.kind === "clock" ? <ClockDialog row={open.row} kind={nextClockKind(open.row)} onClose={() => setOpen(null)} /> : null}
      {open?.kind === "all" ? <ClockAllDialog rows={waiting} onClose={() => setOpen(null)} /> : null}
      {open?.kind === "mark" ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(null)}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Mark {open.row.employee.name}</DialogTitle>
              <DialogDescription>Absent, late and leave need a reason. Clock them in instead if they are here.</DialogDescription>
            </DialogHeader>
            <AttendanceEditor
              row={open.row}
              onSaved={() => {
                toast.success(`${open.row.employee.name} marked`);
                setOpen(null);
              }}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
