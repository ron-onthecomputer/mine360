import { useDeployment } from "@mine360/api-client";
import { harareLocalToIso, isoToHarareLocal } from "@mine360/domain";
import { Button, DataTable, dataTableColumns, panelClass, Skeleton, StatusBadge, useCsvExport } from "@mine360/ui";
import { DownloadIcon, XIcon } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useSearchParams } from "react-router";
import { DayPicker } from "../../shared/components/day-picker";
import { useDayDeployments } from "../../shared/hooks/use-day-deployments";
import { useDayParam } from "../../shared/hooks/use-day-param";
import { addDays } from "../../shared/lib/dates";
import { FigureCell } from "../components/figure-cell";
import { MachineEvidence } from "../components/machine-evidence";
import { TimeCell } from "../components/time-cell";
import { measuredText, pauseText, shiftWorkCsvColumns, toShiftWorkRows, type ShiftWorkRow } from "../lib/shift-work";

const col = dataTableColumns<ShiftWorkRow>();

const loading = <Skeleton className="h-5 w-16" aria-label="Loading" />;

const columns = [
  col.accessor((r) => r.deployment.primary_equipment.code, {
    id: "machine",
    header: "Machine",
    cell: (c) => (
      <span className="flex flex-col">
        <span className="font-mono font-semibold">{c.getValue()}</span>
        <span className="text-xs text-muted-foreground">{c.row.original.deployment.operator.name}</span>
        <span className="text-xs text-muted-foreground">{c.row.original.sectionName}</span>
      </span>
    ),
  }),
  col.accessor((r) => r.deployment.status, { id: "status", header: "Status", cell: (c) => <StatusBadge status={c.row.original.deployment.status} /> }),
  col.display({ id: "released", header: "Released", cell: (c) => (c.row.original.times ? <TimeCell events={[c.row.original.times.released]} /> : loading) }),
  col.display({
    id: "departed",
    header: "Departed (all sources)",
    cell: (c) => (c.row.original.times ? <TimeCell events={c.row.original.times.departures} empty="Not departed" /> : loading),
  }),
  col.display({ id: "start", header: "Work started", cell: (c) => (c.row.original.times ? <TimeCell events={[c.row.original.times.workStarted]} /> : loading) }),
  col.display({
    id: "pauses",
    header: "Pauses",
    cell: (c) => {
      const t = c.row.original.times;
      if (!t) return loading;
      if (t.pauses.length === 0) return <span className="text-muted-foreground">None</span>;
      return <span className="text-sm">{pauseText(t)}</span>;
    },
  }),
  col.display({ id: "finished", header: "Finished", cell: (c) => (c.row.original.times ? <TimeCell events={[c.row.original.times.finished]} /> : loading) }),
  col.display({ id: "returned", header: "Returned", cell: (c) => (c.row.original.times ? <TimeCell events={c.row.original.times.returned} /> : loading) }),
  col.display({
    id: "fuel_expected",
    header: "Fuel expected (L)",
    cell: (c) => (c.row.original.estimates ? <FigureCell value={c.row.original.estimates.fuel.total_l} kind="expected" /> : loading),
  }),
  col.display({
    id: "fuel_remaining",
    header: "Fuel left at return (L)",
    cell: (c) =>
      c.row.original.estimates ? <FigureCell value={c.row.original.estimates.fuel.remaining_after_return_l} kind="expected" /> : loading,
  }),
  col.display({
    id: "output_expected",
    header: "Output expected (t)",
    cell: (c) => (c.row.original.estimates ? <FigureCell value={c.row.original.estimates.output.expected_t} kind="expected" /> : loading),
  }),
  col.display({
    id: "output_camera",
    header: "Camera estimate (t)",
    cell: (c) =>
      c.row.original.estimates ? <FigureCell value={c.row.original.estimates.output.camera_estimate_t} kind="camera_estimate" missing="No camera count" /> : loading,
  }),
  col.display({
    id: "output_measured",
    header: "Measured (t)",
    cell: (c) => {
      const r = c.row.original;
      if (!r.estimates || !r.times) return loading;
      const measured = r.estimates.output.measured_t;
      if (measured.available && measured.value !== null) return <FigureCell value={measured} kind="measured" />;
      // INV-10: the reason, never 0 and never the estimate.
      return <span className="text-sm text-muted-foreground">{measuredText(r)}</span>;
    },
  }),
];

/** Every deployment of a day with its separate times, pauses, fuel and output figures. */
export function ShiftWorkPage() {
  const [date, setDate] = useDayParam();
  const [params, setParams] = useSearchParams();
  const focusId = params.get("deployment");
  const focused = useDeployment(focusId ?? "", { enabled: focusId !== null });
  const day = useDayDeployments(date);
  const exportCsv = useCsvExport();

  // A link to one deployment (?deployment=) opens the day it was planned for.
  const focusDate = focused.data ? isoToHarareLocal(focused.data.planned_start_at).slice(0, 10) : null;
  useEffect(() => {
    if (focusDate && focusDate !== date && !params.get("date")) setDate(focusDate);
  }, [focusDate, date, params, setDate]);

  const rows = useMemo(() => toShiftWorkRows(day.rows, day.sectionName), [day.rows, day.sectionName]);
  const shown = focusId ? rows.filter((r) => r.deployment.id === focusId) : rows;

  const clearFocus = () =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete("deployment");
        return p;
      },
      { replace: true },
    );

  const download = () =>
    exportCsv(`shift-work-${date}`, {
      title: "Mine360 shift work",
      period: { from: harareLocalToIso(`${date}T00:00`), to: harareLocalToIso(`${addDays(date, 1)}T00:00`) },
      limitApplied: day.limitApplied,
      columns: shiftWorkCsvColumns(),
      rows: shown,
    });

  return (
    <div className="flex flex-col gap-4">
      <DayPicker date={date} onChange={setDate} />
      {focusId ? (
        <div className={panelClass("well", "flex flex-wrap items-center gap-2 px-3 py-2 text-sm")}>
          <span>
            Showing one deployment
            {focused.data ? (
              <>
                : <span className="font-mono font-semibold">{focused.data.primary_equipment.code}</span>
              </>
            ) : null}
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={clearFocus}>
            <XIcon aria-hidden="true" />
            Show the whole day
          </Button>
        </div>
      ) : null}
      <DataTable
        caption={`Shift work on ${date}`}
        columns={columns}
        data={shown}
        getRowId={(r) => r.deployment.id}
        numericColumns={["fuel_expected", "fuel_remaining", "output_expected", "output_camera", "output_measured"]}
        isLoading={day.isPending}
        error={day.error?.message ?? null}
        onRetry={day.refetch}
        searchLabel="Search machines and operators"
        emptyTitle={day.shift ? "No deployments this day" : "No shift planned for this day"}
        toolbar={
          <Button type="button" variant="outline" onClick={download} disabled={shown.length === 0 || shown.some((r) => !r.times || !r.estimates)}>
            <DownloadIcon aria-hidden="true" />
            Export CSV
          </Button>
        }
      />
      {/* #10: one machine's day opens to its evidence. */}
      {focusId && focused.data ? <MachineEvidence deployment={focused.data} date={date} /> : null}
    </div>
  );
}
