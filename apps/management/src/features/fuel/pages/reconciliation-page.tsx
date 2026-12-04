import { useFuelReconciliation } from "@mine360/api-client";
import { formatHarare, formatQty } from "@mine360/domain";
import type { FuelReconRow } from "@mine360/schemas";
import { Badge, DataTable, dataTableColumns, EstimateBadge } from "@mine360/ui";
import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import { PeriodPicker } from "../../shared/components/period-picker";
import { periodToParams, usePeriodParam } from "../../shared/hooks/use-period-param";

const col = dataTableColumns<FuelReconRow>();

const litres = (v: number) => formatQty(v, "L");

/**
 * INV-18: issued (store ledger), field-recorded (operators' refuel notes), estimated (planned
 * burn) and sensor are separate columns. Nothing is netted into one figure.
 */
const columns = [
  col.accessor("date", { header: "Day", cell: (c) => formatHarare(`${c.getValue()}T10:00:00Z`, "weekday-date") }),
  col.accessor("equipment_code", { header: "Machine", cell: (c) => <span className="font-mono font-semibold">{c.getValue()}</span> }),
  col.accessor("issued_l", { header: "Issued (L)", cell: (c) => litres(c.getValue()) }),
  col.accessor("field_recorded_l", { header: "Field-recorded (L)", cell: (c) => litres(c.getValue()) }),
  col.accessor("estimated_l", {
    header: () => (
      <span className="inline-flex items-center gap-1">
        Estimated (L) <EstimateBadge kind="expected" />
      </span>
    ),
    cell: (c) => litres(c.getValue()),
  }),
  col.accessor("sensor_l", {
    header: "Sensor (L)",
    sortUndefined: "last",
    cell: (c) => {
      const v = c.getValue() as number | null;
      return v === null ? <span className="text-muted-foreground">No sensor fitted</span> : litres(v);
    },
  }),
  col.accessor("variance_flag", {
    header: "Variance",
    cell: (c) =>
      c.getValue() ? (
        <Badge variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <span>Check variance</span>
        </Badge>
      ) : (
        <span className="inline-flex items-center gap-1 text-sm">
          <CircleCheckIcon aria-hidden="true" className="size-4" />
          Within range
        </span>
      ),
  }),
];

/** Fuel reconciliation per machine and day, with variance rows highlighted. */
export function ReconciliationPage() {
  const [period, setPeriod] = usePeriodParam(7);
  const recon = useFuelReconciliation({ ...periodToParams(period), limit: 200 });
  const rows = recon.data?.items ?? [];
  const flagged = rows.filter((r) => r.variance_flag).length;

  return (
    <section aria-labelledby="recon-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="recon-title" className="text-lg font-medium">
          Reconciliation
        </h2>
        <PeriodPicker period={period} onChange={setPeriod} />
      </div>
      <p className="max-w-prose text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">Issued</span> is what the store gave out (ledger).{" "}
        <span className="font-semibold text-foreground">Field-recorded</span> is what operators logged as added on site.{" "}
        <span className="font-semibold text-foreground">Estimated</span> is the planned burn from the machine's operating figures — an
        estimate, not a ledger entry. <span className="font-semibold text-foreground">Sensor</span> shows only where a fuel sensor is fitted.
      </p>
      {recon.data && flagged > 0 ? (
        <p role="status" className="flex items-center gap-2 text-sm font-semibold">
          <TriangleAlertIcon aria-hidden="true" className="size-4" />
          {flagged} {flagged === 1 ? "row needs" : "rows need"} a check: the server flagged a variance between the figures.
        </p>
      ) : null}
      <DataTable
        caption="Fuel reconciliation"
        columns={columns}
        data={rows}
        numericColumns={["issued_l", "field_recorded_l", "estimated_l", "sensor_l"]}
        getRowId={(r) => `${r.equipment_code}|${r.date}`}
        rowTone={(r) => (r.variance_flag ? "warning" : undefined)}
        isLoading={recon.isPending}
        error={recon.error?.message ?? null}
        onRetry={() => void recon.refetch()}
        searchLabel="Search reconciliation"
        emptyTitle="Nothing to reconcile in this period"
      />
    </section>
  );
}
