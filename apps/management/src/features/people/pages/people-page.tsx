import { problemMessage, useAttendance, useOnDuty, usePeoplePerformance, useSections, useShifts } from "@mine360/api-client";
import { AccountsPanel, RequirePermission, useMe } from "@mine360/auth";
import { currentShift, formatHarare, formatQty, harareToday, shiftLabel } from "@mine360/domain";
import type { Attendance, OnDutyRow, OnDutyStatus, PersonPerformance } from "@mine360/schemas";
import {
  Badge,
  Button,
  DataTable,
  dataTableColumns,
  EmptyState,
  ErrorState,
  EstimateBadge,
  PageHeader,
  SimulatedBadge,
  useCsvExport,
  type CsvColumn,
} from "@mine360/ui";
import { CalendarXIcon, CircleCheckIcon, CircleDashedIcon, HardHatIcon, LogOutIcon, CircleXIcon, ClockIcon, DownloadIcon, PlaneIcon, TriangleAlertIcon } from "lucide-react";
import { Link } from "react-router";
import { useMemo } from "react";
import { ClockTime } from "../../shared/components/clock-time";
import { PeriodPicker } from "../../shared/components/period-picker";
import { periodToParams, usePeriodParam } from "../../shared/hooks/use-period-param";

const STATUS = {
  present: { label: "Present", icon: CircleCheckIcon, variant: "success" },
  late: { label: "Late", icon: ClockIcon, variant: "warning" },
  absent: { label: "Absent", icon: CircleXIcon, variant: "destructive" },
  leave: { label: "On leave", icon: PlaneIcon, variant: "secondary" },
} as const;

const DUTY: Record<OnDutyStatus, { label: string; icon: typeof ClockIcon; variant: "success" | "warning" | "destructive" | "secondary" | "outline" }> = {
  working: { label: "Working", icon: HardHatIcon, variant: "success" },
  late: { label: "Late", icon: ClockIcon, variant: "warning" },
  not_clocked_in: { label: "Not clocked in", icon: CircleDashedIcon, variant: "outline" },
  finished: { label: "Finished", icon: LogOutIcon, variant: "secondary" },
  absent: { label: "Absent", icon: CircleXIcon, variant: "destructive" },
  leave: { label: "On leave", icon: PlaneIcon, variant: "secondary" },
};

const duty = dataTableColumns<OnDutyRow>();
const att = dataTableColumns<Attendance>();
const perf = dataTableColumns<PersonPerformance>();

const PERF_CSV: CsvColumn<PersonPerformance>[] = [
  { header: "Employee", value: (r) => r.employee.name },
  { header: "Job", value: (r) => r.job },
  { header: "Shifts", value: (r) => r.shifts },
  { header: "Present", value: (r) => r.present },
  { header: "Late", value: (r) => r.late },
  { header: "Absent", value: (r) => r.absent },
  { header: "On leave", value: (r) => r.leave },
  { header: "Not marked", value: (r) => r.unmarked },
  { header: "Hours clocked (h)", value: (r) => r.hours_clocked },
  { header: "Clock-ins outside the site", value: (r) => r.clock_ins_outside_site },
  { header: "Deployments", value: (r) => r.deployments },
  { header: "Camera cycles (camera estimate)", value: (r) => r.cycles_accepted ?? "No camera" },
  { header: "Camera estimate (t)", value: (r) => r.camera_estimate_t ?? "Not available" },
  { header: "Measured (t)", value: (r) => r.measured_t ?? "Not measured" },
  { header: "Checklists done", value: (r) => `${r.checklists_completed} of ${r.checklists_expected}` },
];

/**
 * Who is on duty in the current shift (ADD-16): clock-in time, how late and a status label —
 * Working while clocked in during the shift hours.
 */
function OnDuty({ shiftId, sectionName }: { shiftId: string; sectionName: (id: string) => string }) {
  const rows = useOnDuty(shiftId, { refetchInterval: 60_000 });
  const columns = [
    duty.accessor((r) => r.employee.name, { id: "name", header: "Employee" }),
    duty.accessor((r) => `${r.job ?? "—"} · ${r.section_id ? sectionName(r.section_id) : "—"}`, { id: "job", header: "Job and section" }),
    duty.accessor("status", {
      header: "Status",
      cell: (c) => {
        const s = DUTY[c.getValue()];
        return (
          <Badge variant={s.variant}>
            <s.icon aria-hidden="true" />
            {s.label}
          </Badge>
        );
      },
    }),
    duty.accessor((r) => r.clock_in_at ?? "", {
      id: "clock_in",
      header: "Clocked in",
      cell: (c) => (c.row.original.clock_in_at ? formatHarare(c.row.original.clock_in_at, "time") : <span className="text-muted-foreground">—</span>),
    }),
    duty.accessor((r) => r.late_by_min ?? -1, {
      id: "late",
      header: "Late by",
      cell: (c) => (c.row.original.late_by_min !== null ? `${c.row.original.late_by_min} min` : <span className="text-muted-foreground">On time</span>),
    }),
    duty.accessor((r) => r.clock_out_at ?? "", {
      id: "clock_out",
      header: "Clocked out",
      cell: (c) => (c.row.original.clock_out_at ? formatHarare(c.row.original.clock_out_at, "time") : <span className="text-muted-foreground">—</span>),
    }),
  ];
  return (
    <DataTable
      caption="Who is on duty in this shift"
      columns={columns}
      data={rows.data ?? []}
      getRowId={(r) => r.employee.id}
      isLoading={rows.isPending}
      error={rows.error ? problemMessage(rows.error).detail : null}
      onRetry={() => void rows.refetch()}
      searchLabel="Search people on duty"
      emptyTitle="Nobody on this shift's crew"
    />
  );
}

function TodayAttendance() {
  const sections = useSections();
  const sectionName = (id: string) => sections.data?.items.find((s) => s.id === id)?.name ?? id;
  const today = harareToday();
  const shifts = useShifts({ from: today });
  const shift = currentShift(shifts.data?.items ?? []);
  const attendance = useAttendance(shift?.id ?? "", { limit: 200 }, { enabled: Boolean(shift) });
  const columns = [
    att.accessor((a) => a.employee.name, { id: "name", header: "Employee" }),
    att.accessor((a) => a.status ?? "", {
      id: "status",
      header: "Status",
      cell: (c) => {
        const row = c.row.original;
        if (!row.status) return <span className="text-muted-foreground">Not marked</span>;
        const s = STATUS[row.status];
        return (
          <Badge variant={s.variant}>
            <s.icon aria-hidden="true" />
            {s.label}
          </Badge>
        );
      },
    }),
    att.accessor((a) => a.reason ?? "", { id: "reason", header: "Reason", cell: (c) => c.getValue() || <span className="text-muted-foreground">—</span> }),
    att.accessor((a) => a.clock_in?.occurred_at ?? "", {
      id: "clock_in",
      header: "Clock-in",
      cell: (c) => <ClockTime event={c.row.original.clock_in} empty="No clock-in" />,
    }),
    att.accessor((a) => a.marked_by_name ?? "", { id: "marked_by", header: "Marked by", cell: (c) => c.getValue() || <span className="text-muted-foreground">—</span> }),
    att.accessor((a) => a.mismatch ?? "", {
      id: "mismatch",
      header: "Check",
      cell: (c) =>
        c.getValue() ? (
          <span className="inline-flex items-center gap-1 font-semibold">
            <TriangleAlertIcon aria-hidden="true" className="size-4" />
            {c.getValue()}
          </span>
        ) : (
          "OK"
        ),
    }),
  ];
  if (!shifts.isPending && !shift) return <EmptyState icon={CalendarXIcon} title="No shift planned for today" />;
  return (
    <div className="flex flex-col gap-4">
      {shift ? <p className="text-sm font-semibold">{shiftLabel(shift)} · late after 10 min</p> : null}
      {shift ? <OnDuty shiftId={shift.id} sectionName={sectionName} /> : null}
      <DataTable
      caption="Today's attendance across all sections"
      columns={columns}
      data={attendance.data?.items ?? []}
      getRowId={(a) => a.employee.id}
      isLoading={shifts.isPending || attendance.isPending}
      error={attendance.error ? problemMessage(attendance.error).detail : null}
      onRetry={() => void attendance.refetch()}
      searchLabel="Search people"
      emptyTitle="Nobody on today's crew"
    />
    </div>
  );
}

/**
 * People (ADD-84: under Setup): who is on duty today, attendance and clock-ins, and the accounts.
 * Team performance moved to Reports.
 */
export function PeoplePage() {
  const me = useMe();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="People" />
      <section aria-labelledby="today-attendance-title" className="flex flex-col gap-3">
        <h2 id="today-attendance-title" className="text-lg font-medium">
          On duty and attendance
        </h2>
        <TodayAttendance />
      </section>
      <RequirePermission perm={["user.manage", "user.manage.crew"] as const}>
        <section aria-labelledby="accounts-title" className="flex flex-col gap-3">
          <h2 id="accounts-title" className="text-lg font-medium">
            Accounts
          </h2>
          {me ? <AccountsPanel meId={me.id} mySectionIds={me.section_ids} /> : null}
        </section>
      </RequirePermission>
      <p className="text-sm text-muted-foreground">
        Each employee's figures for a period are in <Link to="/reports/team" className="font-medium underline underline-offset-4">Reports › Team performance</Link>.
      </p>
    </div>
  );
}

/**
 * Team performance (moved from People to Reports, ADD-84): each employee's figures for a period.
 * Camera estimates and measured output stay separate (INV-11); CSV starts with the period and
 * limit (INV-26).
 */
export function TeamPerformance() {
  const [period, setPeriod] = usePeriodParam(7);
  const params = useMemo(() => periodToParams(period), [period]);
  const performance = usePeoplePerformance({ ...params, limit: 200 });
  const sections = useSections();
  const sectionName = (id: string) => sections.data?.items.find((s) => s.id === id)?.name ?? id;
  const exportCsv = useCsvExport();
  const rows = performance.data?.items ?? [];

  const columns = [
    perf.accessor((r) => r.employee.name, { id: "name", header: "Employee" }),
    perf.accessor((r) => `${r.job} · ${r.section_ids.map(sectionName).join(", ")}`, { id: "job", header: "Job and section" }),
    perf.accessor((r) => r.present, {
      id: "attendance",
      header: "Attendance",
      cell: (c) => {
        const r = c.row.original;
        return `${r.present} present · ${r.late} late · ${r.absent} absent · ${r.leave} leave${r.unmarked ? ` · ${r.unmarked} not marked` : ""} (of ${r.shifts})`;
      },
    }),
    perf.accessor("hours_clocked", { header: "Hours clocked (h)", cell: (c) => formatQty(c.getValue(), "h") }),
    perf.accessor("clock_ins_outside_site", {
      header: "Clock-ins outside",
      cell: (c) =>
        c.getValue() > 0 ? (
          <span className="inline-flex items-center gap-1 font-semibold">
            <TriangleAlertIcon aria-hidden="true" className="size-4" /> {c.getValue()}
          </span>
        ) : (
          0
        ),
    }),
    perf.accessor("deployments", { header: "Deployments" }),
    perf.accessor((r) => r.camera_estimate_t, {
      id: "camera",
      header: () => (
        <span className="inline-flex items-center gap-1">
          Output <EstimateBadge kind="camera_estimate" />
        </span>
      ),
      cell: (c) => {
        const r = c.row.original;
        if (r.camera_estimate_t === null) return <span className="text-muted-foreground">No camera estimate</span>;
        return `${formatQty(r.camera_estimate_t, "t")} (${r.cycles_accepted ?? 0} cycles)`;
      },
    }),
    perf.accessor((r) => r.measured_t, {
      id: "measured",
      header: () => (
        <span className="inline-flex items-center gap-1">
          Output <EstimateBadge kind="measured" />
        </span>
      ),
      // INV-10: missing is "Not measured", never 0.
      cell: (c) => formatQty(c.row.original.measured_t, "t") ?? <span className="text-muted-foreground">Not measured</span>,
    }),
    perf.accessor((r) => r.checklists_completed, {
      id: "checklists",
      header: "Safety checklists",
      cell: (c) => `${c.row.original.checklists_completed} of ${c.row.original.checklists_expected}`,
    }),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Team performance" />
      <section aria-labelledby="performance-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="performance-title" className="flex flex-wrap items-center gap-2 text-lg font-medium">
            Employee performance
            {rows.some((r) => r.simulated) ? <SimulatedBadge /> : null}
          </h2>
          <RequirePermission perm="report.export">
            <Button
              variant="outline"
              disabled={!performance.data}
              onClick={() =>
                performance.data &&
                exportCsv(`mine360-people-${period.from}-to-${period.to}`, {
                  title: "Mine360 employee performance",
                  period: params,
                  limitApplied: performance.data.next_cursor ? performance.data.limit_applied : null,
                  columns: PERF_CSV,
                  rows,
                })
              }
            >
              <DownloadIcon aria-hidden="true" />
              Export people CSV
            </Button>
          </RequirePermission>
        </div>
        <PeriodPicker period={period} onChange={setPeriod} />
        {performance.error ? (
          <ErrorState title={problemMessage(performance.error).title} message={problemMessage(performance.error).detail} onRetry={() => void performance.refetch()} />
        ) : (
          <DataTable
            caption="Employee performance for the period"
            columns={columns}
            data={rows}
            numericColumns={["hours_clocked", "deployments"]}
            getRowId={(r) => r.employee.id}
            isLoading={performance.isPending}
            searchLabel="Search employees"
            emptyTitle="No employees in this period"
          />
        )}
      </section>
    </div>
  );
}
