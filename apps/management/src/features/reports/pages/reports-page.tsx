import { problemMessage, useFuelReconciliation } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatQty, harareToday } from "@mine360/domain";
import type { FuelReconRow } from "@mine360/schemas";
import { Button, cn, type CsvColumn, DataTable, dataTableColumns, ErrorState, PageHeader, panelClass, useCsvExport } from "@mine360/ui";
import { DownloadIcon, TriangleAlertIcon } from "lucide-react";
import { useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { CostPerTonneCard } from "../../production/components/cost-per-tonne-card";
import { FunnelCard } from "../../production/components/funnel-card";
import { PeriodPicker } from "../../shared/components/period-picker";
import { periodToParams, usePeriodParam, type Period } from "../../shared/hooks/use-period-param";
import { PeriodReport } from "../components/period-report";
import { addDays } from "../../shared/lib/dates";

const PRESETS = [
  { key: "day", label: "Daily", days: 1 },
  { key: "week", label: "Weekly", days: 7 },
  { key: "month", label: "Monthly", days: 30 },
] as const;

const col = dataTableColumns<FuelReconRow>();
const FUEL_CSV: CsvColumn<FuelReconRow>[] = [
  { header: "Date", value: (r) => r.date },
  { header: "Machine", value: (r) => r.equipment_code },
  { header: "Issued from store (L)", value: (r) => r.issued_l },
  { header: "Recorded in the field (L)", value: (r) => r.field_recorded_l },
  { header: "Estimated use (L)", value: (r) => r.estimated_l },
  { header: "Sensor (L)", value: (r) => r.sensor_l ?? "No sensor" },
  { header: "Needs review", value: (r) => (r.variance_flag ? "Yes" : "No") },
];

/**
 * Reports for company directors: daily, weekly or monthly. Production stages stay separate
 * (INV-16), fuel columns stay separate (INV-18) and every CSV starts with the period and the
 * record limit (INV-26).
 */
export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const preset = PRESETS.find((p) => p.key === params.get("period"));
  const [period, setPeriodParam] = usePeriodParam(preset?.days ?? 7);
  const today = harareToday();
  const apiPeriod = useMemo(() => periodToParams(period), [period]);
  const fuel = useFuelReconciliation({ ...apiPeriod, limit: 200 });
  const exportCsv = useCsvExport();

  const choosePreset = (key: (typeof PRESETS)[number]["key"], days: number) => {
    const next: Period = { from: addDays(today, -(days - 1)), to: today };
    setParams({ period: key, from: next.from, to: next.to }, { replace: true });
  };

  const columns = [
    col.accessor("date", { header: "Date" }),
    col.accessor("equipment_code", { header: "Machine" }),
    col.accessor("issued_l", { header: "Issued (L)", cell: (c) => formatQty(c.getValue(), "L") }),
    col.accessor("field_recorded_l", { header: "Field-recorded (L)", cell: (c) => formatQty(c.getValue(), "L") }),
    col.accessor("estimated_l", { header: "Estimated (L)", cell: (c) => formatQty(c.getValue(), "L") }),
    col.accessor("sensor_l", { header: "Sensor (L)", cell: (c) => formatQty(c.getValue(), "L") ?? <span className="text-muted-foreground">No sensor</span> }),
    col.accessor("variance_flag", {
      header: "Review",
      cell: (c) =>
        c.getValue() ? (
          <span className="inline-flex items-center gap-1 font-semibold">
            <TriangleAlertIcon aria-hidden="true" className="size-4" /> Needs review
          </span>
        ) : (
          "OK"
        ),
    }),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Reports" description="Daily, weekly and monthly figures for company directors: profit and loss, production, fuel, cash, equipment, attendance and alerts. CSV or PDF." />
      <div className="flex flex-col gap-3">
        <div role="group" aria-label="Report period" className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <Button
              key={p.key}
              variant={preset?.key === p.key ? "default" : "outline"}
              aria-pressed={preset?.key === p.key}
              onClick={() => choosePreset(p.key, p.days)}
              className={cn("min-h-control")}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <PeriodPicker
          period={period}
          onChange={(next) => {
            setPeriodParam(next);
          }}
        />
      </div>

      <section aria-labelledby="period-report-title" className="flex flex-col gap-3">
        <h2 id="period-report-title" className="text-lg font-medium">
          Report for the period
        </h2>
        <PeriodReport from={period.from} to={addDays(period.to, 1)} label={`${period.from}-to-${period.to}`} />
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <FunnelCard params={apiPeriod} />
        <CostPerTonneCard params={apiPeriod} />
      </div>

      <section aria-labelledby="fuel-report-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="fuel-report-title" className="text-lg font-medium">
            Fuel: issued, field-recorded, estimated and sensor
          </h2>
          <RequirePermission perm="report.export">
            <Button
              variant="outline"
              disabled={!fuel.data}
              onClick={() =>
                fuel.data &&
                exportCsv(`mine360-fuel-${period.from}-to-${period.to}`, {
                  title: "Mine360 fuel reconciliation",
                  period: apiPeriod,
                  limitApplied: fuel.data.next_cursor ? fuel.data.limit_applied : null,
                  columns: FUEL_CSV,
                  rows: fuel.data.items,
                })
              }
            >
              <DownloadIcon aria-hidden="true" />
              Export fuel CSV
            </Button>
          </RequirePermission>
        </div>
        {fuel.error ? (
          <ErrorState title={problemMessage(fuel.error).title} message={problemMessage(fuel.error).detail} onRetry={() => void fuel.refetch()} />
        ) : (
          <DataTable
            caption="Fuel reconciliation for the period"
            columns={columns}
            data={fuel.data?.items ?? []}
            numericColumns={["issued_l", "field_recorded_l", "estimated_l", "sensor_l"]}
            getRowId={(r) => `${r.date}-${r.equipment_code}`}
            isLoading={fuel.isPending}
            searchLabel="Search fuel rows"
            emptyTitle="No fuel figures in this period"
          />
        )}
      </section>

      <section aria-labelledby="more-reports-title" className={panelClass("card", "flex flex-col gap-2")}>
        <h2 id="more-reports-title" className="text-lg font-medium">
          More exports
        </h2>
        <ul className="flex flex-col gap-1">
          <li>
            <Link to={`/equipment/reports?from=${period.from}&to=${period.to}`} className="font-semibold underline underline-offset-4">
              Equipment report (CSV): hours, fuel and output per machine
            </Link>
          </li>
          <li>
            <Link to={`/equipment/shift-work?from=${period.from}&to=${period.to}`} className="font-semibold underline underline-offset-4">
              Shift work: every time with its source (CSV)
            </Link>
          </li>
          <li>
            <Link to={`/production?from=${period.from}&to=${period.to}`} className="font-semibold underline underline-offset-4">
              Production records for the period
            </Link>
          </li>
        </ul>
      </section>
    </div>
  );
}
