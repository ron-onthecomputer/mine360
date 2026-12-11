import { problemMessage, useExecutiveSummary, usePeoplePerformance } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatQty, harareLocalToIso } from "@mine360/domain";
import type { PersonPerformance } from "@mine360/schemas";
import { Button, DataTable, dataTableColumns, EstimateBadge, ErrorState, PageHeader, SectionCard, SimulatedBadge, useCsvExport } from "@mine360/ui";
import { DownloadIcon, FileChartColumnIcon, UsersIcon } from "lucide-react";
import { summaryCsv } from "../summary/csv";
import { PeriodSwitch } from "../shared/period-switch";
import { usePeriod } from "../shared/period";

const col = dataTableColumns<PersonPerformance>();

/**
 * Reports (ADD-85): the period's summary as a CSV for directors (INV-26) and team performance
 * (moved here from the dashboards). Camera estimates and measured output stay apart (INV-11).
 */
export function ReportsPage() {
  const [period, setPeriod] = usePeriod("week");
  const summary = useExecutiveSummary({ from: period.from, to: period.to });
  const performance = usePeoplePerformance({ from: harareLocalToIso(`${period.from}T00:00`), to: harareLocalToIso(`${period.to}T00:00`), limit: 200 });
  const exportCsv = useCsvExport();
  const rows = performance.data?.items ?? [];

  const columns = [
    col.accessor((r) => r.employee.name, { id: "name", header: "Employee" }),
    col.accessor("job", { header: "Job" }),
    col.accessor("present", {
      header: "Attendance",
      cell: (c) => {
        const r = c.row.original;
        return `${r.present} present · ${r.late} late · ${r.absent} absent · ${r.leave} leave${r.unmarked ? ` · ${r.unmarked} not marked` : ""} (of ${r.shifts})`;
      },
    }),
    col.accessor("hours_clocked", { header: "Hours clocked (h)", cell: (c) => formatQty(c.getValue(), "h") }),
    col.accessor("deployments", { header: "Deployments" }),
    col.accessor((r) => r.camera_estimate_t, {
      id: "camera",
      header: () => (
        <span className="inline-flex items-center gap-1">
          Output <EstimateBadge kind="camera_estimate" />
        </span>
      ),
      cell: (c) => (c.row.original.camera_estimate_t === null ? <span className="text-muted-foreground">No camera estimate</span> : formatQty(c.row.original.camera_estimate_t, "t")),
    }),
    col.accessor((r) => r.measured_t, {
      id: "measured",
      header: () => (
        <span className="inline-flex items-center gap-1">
          Output <EstimateBadge kind="measured" />
        </span>
      ),
      cell: (c) => formatQty(c.row.original.measured_t, "t") ?? <span className="text-muted-foreground">Not measured</span>,
    }),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Reports" description="The period's summary for directors, and each employee's figures." />
      <PeriodSwitch period={period} onChange={setPeriod} />

      <SectionCard title="Summary for directors" icon={FileChartColumnIcon} description="Fuel, cash, output by stage and section, problems and attendance. The CSV starts with the period.">
        {summary.error ? (
          <ErrorState message={problemMessage(summary.error).detail} onRetry={() => void summary.refetch()} />
        ) : (
          <RequirePermission perm="report.export" fallback={<p className="text-sm text-muted-foreground">You may view reports but not export them.</p>}>
            <Button
              variant="outline"
              className="self-start"
              disabled={!summary.data}
              onClick={() => {
                if (!summary.data) return;
                const csv = summaryCsv(summary.data, period);
                exportCsv(csv.name, csv.options);
              }}
            >
              <DownloadIcon aria-hidden="true" />
              Export the {period.label} summary (CSV)
            </Button>
          </RequirePermission>
        )}
      </SectionCard>

      <SectionCard title="Team performance" icon={UsersIcon} action={rows.some((r) => r.simulated) ? <SimulatedBadge /> : undefined} description="Attendance, hours and output per employee in the period.">
        {performance.error ? (
          <ErrorState title={problemMessage(performance.error).title} message={problemMessage(performance.error).detail} onRetry={() => void performance.refetch()} />
        ) : (
          <DataTable
            caption="Team performance for the period"
            columns={columns}
            data={rows}
            numericColumns={["hours_clocked", "deployments"]}
            getRowId={(r) => r.employee.id}
            isLoading={performance.isPending}
            searchLabel="Search employees"
            emptyTitle="No employees in this period"
          />
        )}
      </SectionCard>
    </div>
  );
}
