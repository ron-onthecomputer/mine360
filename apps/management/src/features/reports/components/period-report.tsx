import { problemMessage, useProfitAndLoss, useReportSummary } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatMoney, formatQty } from "@mine360/domain";
import type { ProfitAndLoss, ReportSummary } from "@mine360/schemas";
import { Button, cn, ErrorState, panelClass, Skeleton, useCsvExport, type CsvColumn } from "@mine360/ui";
import { DownloadIcon, PrinterIcon, TriangleAlertIcon } from "lucide-react";

const STAGE_LABELS = { excavated: "Excavated", delivered: "Delivered", plant_fed: "Plant fed", processed: "Processed", gold_recovered: "Gold recovered" } as const;

interface Row {
  section: string;
  item: string;
  value: string;
}

function summaryRows(s: ReportSummary): Row[] {
  return [
    ...s.production.map((p) => ({ section: "Production", item: STAGE_LABELS[p.stage], value: p.quantity === null ? "Not recorded" : `${p.quantity} ${p.unit}` })),
    { section: "Fuel", item: "Issued from the store", value: `${s.fuel.issued_l} L` },
    { section: "Fuel", item: "Recorded in the field", value: `${s.fuel.field_recorded_l} L` },
    { section: "Fuel", item: "Estimated use", value: `${s.fuel.estimated_l} L` },
    { section: "Fuel", item: "Days needing review", value: String(s.fuel.rows_needing_review) },
    { section: "Cash", item: "Requests", value: String(s.cash.requests) },
    { section: "Cash", item: "Requested", value: formatMoney(s.cash.requested) },
    { section: "Cash", item: "Released", value: formatMoney(s.cash.released) },
    { section: "Cash", item: "Receipts verified", value: formatMoney(s.cash.verified) },
    { section: "Cash", item: "Change returned", value: formatMoney(s.cash.returned) },
    { section: "Cash", item: "Still to explain", value: formatMoney(s.cash.unexplained) },
    ...s.equipment.map((m) => ({ section: "Equipment", item: m.equipment_code, value: `${m.deployments} released · ${m.returned} returned · ${m.cancelled} cancelled` })),
    { section: "Attendance", item: "Present", value: String(s.attendance.present) },
    { section: "Attendance", item: "Late", value: String(s.attendance.late) },
    { section: "Attendance", item: "Absent", value: String(s.attendance.absent) },
    { section: "Attendance", item: "On leave", value: String(s.attendance.leave) },
    { section: "Alerts", item: "Critical", value: String(s.alerts.critical) },
    { section: "Alerts", item: "Warning", value: String(s.alerts.warning) },
    { section: "Alerts", item: "Information", value: String(s.alerts.info) },
  ];
}

function pnlRows(p: ProfitAndLoss): Row[] {
  return [
    { section: "Income", item: `Gold sold (${p.gold_sold_g} g)`, value: formatMoney(p.income) },
    ...p.costs.map((c) => ({ section: "Costs", item: `${c.label} (${c.entries})`, value: formatMoney(c.amount) })),
    { section: "Costs", item: "Total costs", value: formatMoney(p.total_costs) },
    { section: "Result", item: "Profit (loss when negative)", value: formatMoney(p.profit) },
    ...p.notes.map((n) => ({ section: "Not included / notes", item: n, value: "" })),
  ];
}

const CSV: CsvColumn<Row>[] = [
  { header: "Section", value: (r) => r.section },
  { header: "Item", value: (r) => r.item },
  { header: "Value", value: (r) => r.value },
];

function Block({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section aria-label={title} className={panelClass("card", "flex flex-col gap-2 break-inside-avoid")}>
      <h3 className="text-base font-medium">{title}</h3>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        {rows.map((r) => (
          <div key={`${r.section}-${r.item}`} className="contents">
            <dt className="text-muted-foreground">{r.item}</dt>
            <dd className="tabular text-right font-medium">{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * ADD-31: the period's report (production, fuel, cash, equipment, attendance, alerts) and ADD-30 the
 * profit and loss. CSV files start with the period and the limit (INV-26); "Print / save as PDF"
 * prints the page, whose first lines state the period and what is not included.
 */
export function PeriodReport({ from, to, label }: { from: string; to: string; label: string }) {
  const params = { from, to };
  const summary = useReportSummary(params);
  const pnl = useProfitAndLoss(params);
  const exportCsv = useCsvExport();
  const isoPeriod = { from: `${from}T00:00:00+02:00`, to: `${to}T00:00:00+02:00` };
  const exportRows = (name: string, title: string, rows: Row[]) =>
    exportCsv(`mine360-${name}-${label}`, { title, period: isoPeriod, limitApplied: null, columns: CSV, rows });

  if (summary.isPending || pnl.isPending) return <Skeleton className="h-64 w-full" aria-label="Loading the report" />;
  if (summary.isError) return <ErrorState message={problemMessage(summary.error).detail} onRetry={() => void summary.refetch()} />;
  const s = summary.data;
  const rows = summaryRows(s);
  const pick = (section: string) => rows.filter((r) => r.section === section);
  const negative = pnl.data ? Number(pnl.data.profit.amount) < 0 : false;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <RequirePermission perm="report.export">
          <Button variant="outline" onClick={() => exportRows("report", "Mine360 period report", rows)}>
            <DownloadIcon aria-hidden="true" />
            Export report CSV
          </Button>
          {pnl.data ? (
            <Button variant="outline" onClick={() => pnl.data && exportRows("profit-and-loss", "Mine360 profit and loss", pnlRows(pnl.data))}>
              <DownloadIcon aria-hidden="true" />
              Export P&amp;L CSV
            </Button>
          ) : null}
        </RequirePermission>
        <Button onClick={() => window.print()}>
          <PrinterIcon aria-hidden="true" />
          Print / save as PDF
        </Button>
      </div>
      {/* INV-26: the period first, so a printed or saved copy always states it. */}
      <p className="text-sm font-medium">
        Period {from} to {to} (end not included){s.notes.length > 0 ? ` · ${s.notes.join(" · ")}` : ""}
      </p>
      {pnl.data ? (
        <section aria-label="Profit and loss" className={panelClass("card", "flex flex-col gap-3 break-inside-avoid")}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-lg font-medium">Profit and loss ({pnl.data.currency})</h3>
            <p className={cn("tabular text-2xl font-semibold", negative && "text-destructive")}>
              {negative ? <TriangleAlertIcon aria-hidden="true" className="mr-1 inline size-5" /> : null}
              {formatMoney(pnl.data.profit)} {negative ? "loss" : "profit"}
            </p>
          </div>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="font-semibold">Income: gold sold ({formatQty(pnl.data.gold_sold_g, "g")})</dt>
            <dd className="tabular text-right font-semibold">{formatMoney(pnl.data.income)}</dd>
            {pnl.data.costs.map((c) => (
              <div key={c.category} className="contents">
                <dt className="text-muted-foreground">
                  {c.label} ({c.entries})
                </dt>
                <dd className="tabular text-right">− {formatMoney(c.amount)}</dd>
              </div>
            ))}
            <dt className="border-t pt-1 font-semibold">Total costs</dt>
            <dd className="tabular border-t pt-1 text-right font-semibold">{formatMoney(pnl.data.total_costs)}</dd>
          </dl>
          <ul aria-label="Not included" className="list-disc pl-5 text-xs text-muted-foreground">
            {pnl.data.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Block title="Production (each stage separately)" rows={pick("Production")} />
        <Block title="Fuel (issued, field and estimated apart)" rows={pick("Fuel")} />
        <Block title="Cash (USD)" rows={pick("Cash")} />
        <Block title="Equipment" rows={pick("Equipment").length > 0 ? pick("Equipment") : [{ section: "Equipment", item: "No machines released", value: "" }]} />
        <Block title="Attendance" rows={pick("Attendance")} />
        <Block title="Alerts" rows={pick("Alerts")} />
      </div>
    </div>
  );
}
