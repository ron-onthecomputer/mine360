import type { Attendance } from "@mine360/schemas";
import { DataTable, dataTableColumns, NeedsConnectionButton, type DataTableColumn } from "@mine360/ui";
import { LogInIcon, LogOutIcon, PencilIcon, TriangleAlertIcon } from "lucide-react";
import { ClockTime } from "../../shared/components/clock-time";
import { AttendanceStatusBadge } from "./attendance-status-badge";
import { attendanceOrder, nextClockKind } from "../lib/attendance";

const col = dataTableColumns<Attendance>();

export interface AttendanceTableProps {
  rows: Attendance[];
  /** Machines each worker operates on this shift (from the releases), by employee id. */
  machines: ReadonlyMap<string, string[]>;
  canMark: boolean;
  onClock: (row: Attendance) => void;
  onMark: (row: Attendance) => void;
}

const dash = <span className="text-muted-foreground">—</span>;

/**
 * ADD-41: the crew as a table. Name · Role / machine · Status · Reason · Clock in · Clock out ·
 * Check · actions. Clock times carry their source (INV-02). Every action needs the server and says
 * "Needs connection" offline (INV-23); a Boss sees the table without the actions (INV-20).
 */
export function AttendanceTable({ rows, machines, canMark, onClock, onMark }: AttendanceTableProps) {
  const columns: DataTableColumn<Attendance>[] = [
    col.accessor((a) => a.employee.name, { id: "name", header: "Name", cell: (c) => <span className="font-medium">{c.getValue()}</span> }),
    col.accessor((a) => [a.job, ...(machines.get(a.employee.id) ?? [])].filter(Boolean).join(" · "), {
      id: "role",
      header: "Role / machine",
      cell: (c) => c.getValue() || dash,
    }),
    col.accessor((a) => a.status ?? "not marked", {
      id: "status",
      header: "Status",
      cell: (c) => <AttendanceStatusBadge status={c.row.original.status} />,
    }),
    col.accessor((a) => a.reason ?? "", { id: "reason", header: "Reason", cell: (c) => c.getValue() || dash }),
    col.accessor((a) => a.clock_in?.occurred_at ?? "", {
      id: "clock_in",
      header: "Clock in",
      cell: (c) => <ClockTime event={c.row.original.clock_in} empty="Not clocked in" />,
    }),
    col.accessor((a) => a.clock_out?.occurred_at ?? "", {
      id: "clock_out",
      header: "Clock out",
      cell: (c) => <ClockTime event={c.row.original.clock_out} empty="—" />,
    }),
    col.accessor((a) => a.mismatch ?? "", {
      id: "check",
      header: "Check",
      cell: (c) =>
        c.getValue() ? (
          <span className="inline-flex items-start gap-1 font-semibold">
            <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {c.getValue()}
          </span>
        ) : (
          "OK"
        ),
    }),
  ];
  if (canMark) {
    columns.push(
      col.display({
        id: "actions",
        header: "Actions",
        cell: (c) => {
          const row = c.row.original;
          const kind = nextClockKind(row);
          const ClockIcon = kind === "in" ? LogInIcon : LogOutIcon;
          return (
            <div className="flex flex-wrap gap-2">
              <NeedsConnectionButton size="sm" variant={kind === "in" ? "default" : "outline"} onClick={() => onClock(row)}>
                <ClockIcon aria-hidden="true" />
                <span aria-hidden="true">Clock {kind}</span>
                <span className="sr-only">{`Clock ${kind} ${row.employee.name}`}</span>
              </NeedsConnectionButton>
              <NeedsConnectionButton size="sm" variant="outline" onClick={() => onMark(row)}>
                <PencilIcon aria-hidden="true" />
                <span aria-hidden="true">Mark</span>
                <span className="sr-only">{`Mark ${row.employee.name}`}</span>
              </NeedsConnectionButton>
            </div>
          );
        },
      }),
    );
  }

  return (
    <DataTable
      caption="Crew attendance for this shift"
      columns={columns}
      data={[...rows].sort(attendanceOrder)}
      getRowId={(a) => a.employee.id}
      pageSize={50}
      searchLabel="Search the crew"
      emptyTitle="Nobody matches"
      rowTone={(a) => (a.mismatch ? "warning" : undefined)}
    />
  );
}
