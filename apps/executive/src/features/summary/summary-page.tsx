import { problemMessage, useExecutiveSummary } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { BUDGET_CATEGORY_LABELS, formatMoney, formatQty, harareLocalToIso, harareToday, STAGE_LABELS } from "@mine360/domain";
import { isPositiveMoney, type EstimateValue, type ExecutiveSummary, type StageTotal } from "@mine360/schemas";
import {
  AttentionRow,
  Button,
  CountStat,
  ErrorState,
  EvidenceLink,
  FigureRow,
  PageHeader,
  SectionCard,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useCsvExport,
  type CsvColumn,
} from "@mine360/ui";
import { BanknoteIcon, DownloadIcon, FactoryIcon, FuelIcon, TriangleAlertIcon, TruckIcon, UsersIcon } from "lucide-react";
import { PeriodSwitch } from "../shared/period-switch";
import { addDays, usePeriod, type ExecutivePeriod } from "../shared/period";

const litres = (n: number) => formatQty(n, "L") ?? "—";
const tpl = (n: number | null) => (n === null ? "Not known" : `${n} t/L`);
const stageText = (s: StageTotal) => (s.quantity === null ? "Not recorded" : (formatQty(s.quantity, s.unit) ?? "—"));
const query = (p: ExecutivePeriod) => `view=${p.view}&date=${p.from}`;
/** The day the Machines page opens on: the day itself, else the period's last day up to today. */
const machinesDay = (p: ExecutivePeriod) => {
  const last = addDays(p.to, -1);
  const today = harareToday();
  return p.view === "day" ? p.from : last < today ? last : today;
};

/** A measured figure from the period's stage records, beside the plan and the estimate (INV-11). */
function measured(stage: StageTotal | undefined, what: string): EstimateValue {
  const value = stage?.quantity ?? null;
  return { kind: "measured", value, unit: stage?.unit ?? "t", available: value !== null, assumptions: value === null ? [`Not measured — no ${what} records in the period`] : [`Sum of the period's ${what} records`] };
}

interface Row {
  section: string;
  item: string;
  value: string;
}

/** The period's summary as rows, for the CSV (INV-26: the period goes first). */
function csvRows(s: ExecutiveSummary): Row[] {
  return [
    { section: "Fuel", item: "Planned (L)", value: String(s.fuel.planned_l) },
    { section: "Fuel", item: "Issued from the store (L)", value: String(s.fuel.issued_l) },
    { section: "Fuel", item: "Recorded in the field (L)", value: String(s.fuel.field_recorded_l) },
    { section: "Fuel", item: "Estimated use (L)", value: String(s.fuel.estimated_l) },
    { section: "Fuel", item: "Beyond the plan (L)", value: String(s.fuel.beyond_plan_l) },
    { section: "Fuel", item: "Planned t/L", value: tpl(s.fuel.planned_t_per_l) },
    { section: "Fuel", item: "Actual t/L (estimate from trip counts)", value: tpl(s.fuel.actual_t_per_l) },
    { section: "Fuel", item: "Site baseline t/L", value: tpl(s.fuel.baseline_t_per_l) },
    { section: "Cash", item: "Approved within the budget", value: formatMoney(s.cash.within_plan) },
    { section: "Cash", item: "Approved outside the budget", value: formatMoney(s.cash.outside_plan) },
    { section: "Cash", item: `Waiting for you (${s.cash.waiting.count})`, value: formatMoney(s.cash.waiting.amount) },
    { section: "Cash", item: "Released", value: formatMoney(s.cash.released) },
    { section: "Cash", item: "Receipts verified", value: formatMoney(s.cash.verified) },
    { section: "Cash", item: "Change returned", value: formatMoney(s.cash.returned) },
    { section: "Cash", item: "Still to explain", value: formatMoney(s.cash.unexplained) },
    { section: "Output", item: "Expected (plan, t)", value: s.output.expected_t.value === null ? "No plan" : String(s.output.expected_t.value) },
    { section: "Output", item: "Expected gold (plan, g)", value: s.output.expected_gold_g.value === null ? "Not known" : String(s.output.expected_gold_g.value) },
    { section: "Output", item: "Stockpile (estimate from trip counts, t)", value: s.output.stockpile_t.value === null ? "No trips" : String(s.output.stockpile_t.value) },
    ...s.output.by_section.flatMap((sec) => sec.stages.map((st) => ({ section: `Output: ${sec.section}`, item: STAGE_LABELS[st.stage], value: stageText(st) }))),
    ...s.problems.map((p) => ({ section: "Problems", item: p.section?.name ?? "Site-wide", value: `${p.open} open (${p.critical_open} critical) · ${p.resolved} resolved` })),
    { section: "Attendance", item: "Present", value: String(s.attendance.present) },
    { section: "Attendance", item: "Late", value: String(s.attendance.late) },
    { section: "Attendance", item: "Absent", value: String(s.attendance.absent) },
    { section: "Attendance", item: "On leave", value: String(s.attendance.leave) },
  ];
}

const CSV: CsvColumn<Row>[] = [
  { header: "Section", value: (r) => r.section },
  { header: "Item", value: (r) => r.item },
  { header: "Value", value: (r) => r.value },
];

/** SCP-01: what needs the Boss first, most serious first, each with its evidence. */
function Attention({ s, period }: { s: ExecutiveSummary; period: ExecutivePeriod }) {
  const waiting = s.decisions.budget_lines + s.decisions.cash_requests + s.decisions.fuel_requests;
  const critical = s.problems.reduce((n, p) => n + p.critical_open, 0);
  const items = [
    critical > 0 && (
      <AttentionRow key="critical" severity="critical" title={`${critical} safety stop(s) still open`} detail="A worker stopped work for safety." actions={<EvidenceLink to="/problems">See the problems</EvidenceLink>} />
    ),
    waiting > 0 && (
      <AttentionRow
        key="decisions"
        severity="warning"
        title={`${waiting} decision(s) wait for you`}
        detail={`${s.decisions.budget_lines} budget line(s) · ${s.decisions.cash_requests} cash request(s) over budget · ${s.decisions.fuel_requests} fuel request(s) beyond the plan`}
        actions={<EvidenceLink to="/decisions">Decide</EvidenceLink>}
      />
    ),
    s.fuel.beyond_plan_l > 0 && (
      <AttentionRow key="fuel" severity="warning" title={`${litres(s.fuel.beyond_plan_l)} issued beyond the fuel plan`} detail="Fuel issued above a machine's planned litres for the day." actions={<EvidenceLink to={`/machines?date=${machinesDay(period)}`}>See the machines</EvidenceLink>} />
    ),
    isPositiveMoney(s.cash.unexplained) && (
      <AttentionRow key="cash" severity="warning" title={`${formatMoney(s.cash.unexplained)} released but not yet explained`} detail="Released cash without verified receipts or returned change." actions={<EvidenceLink to={`/cash?${query(period)}`}>See the cash</EvidenceLink>} />
    ),
  ].filter(Boolean);
  if (items.length === 0) return null;
  return (
    <section aria-label="Needs your attention" className="flex flex-col gap-2">
      {items}
    </section>
  );
}

/** ADD-54: the period at a glance. Planned, estimated and measured apart (INV-11); every card opens its evidence (SCP-02). */
export function SummaryPage() {
  const [period, setPeriod] = usePeriod("day");
  const summary = useExecutiveSummary({ from: period.from, to: period.to });
  const exportCsv = useCsvExport();
  const s = summary.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Summary"
        description="Fuel, cash, output, problems and attendance for a day, a week or a month. Plans, estimates and measured figures stay side by side."
        actions={
          s ? (
            <RequirePermission perm="report.export">
              <Button
                variant="outline"
                onClick={() =>
                  exportCsv(`mine360-executive-${period.view}-${period.from}`, {
                    title: "Mine360 executive summary",
                    period: { from: harareLocalToIso(`${period.from}T00:00`), to: harareLocalToIso(`${period.to}T00:00`) },
                    limitApplied: null,
                    columns: CSV,
                    rows: csvRows(s),
                  })
                }
              >
                <DownloadIcon aria-hidden="true" />
                Export CSV
              </Button>
            </RequirePermission>
          ) : null
        }
      />
      <PeriodSwitch period={period} onChange={setPeriod} />
      {summary.isPending ? (
        <Skeleton className="h-96 w-full" aria-label="Loading the summary" />
      ) : summary.isError ? (
        <ErrorState message={problemMessage(summary.error).detail} onRetry={() => void summary.refetch()} />
      ) : s ? (
        <>
          <Attention s={s} period={period} />
          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Fuel" icon={FuelIcon} to={`/plan?date=${period.from}`} linkLabel="Fuel: open the plan and forecast" description="Planned, issued, recorded in the field and estimated, each apart.">
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <CountStat label="Planned" value={litres(s.fuel.planned_l)} />
                <CountStat label="Issued from the store" value={litres(s.fuel.issued_l)} />
                <CountStat label="Recorded in the field" value={litres(s.fuel.field_recorded_l)} />
                <CountStat label="Estimated use" value={litres(s.fuel.estimated_l)} />
                <CountStat label="Beyond the plan" value={litres(s.fuel.beyond_plan_l)} warn={s.fuel.beyond_plan_l > 0} />
              </dl>
              <dl aria-label="Tonnes per litre" className="grid grid-cols-3 gap-4 border-t pt-3">
                <CountStat label="Planned t/L" value={tpl(s.fuel.planned_t_per_l)} />
                <CountStat label="Actual t/L (estimate)" value={tpl(s.fuel.actual_t_per_l)} warn={s.fuel.actual_t_per_l !== null && s.fuel.baseline_t_per_l !== null && s.fuel.actual_t_per_l < s.fuel.baseline_t_per_l} />
                <CountStat label="Site baseline" value={tpl(s.fuel.baseline_t_per_l)} />
              </dl>
            </SectionCard>

            <SectionCard title="Cash" icon={BanknoteIcon} to={`/cash?${query(period)}`} linkLabel="Cash: open the cash summary" description="USD. Within the budget the System approves; outside it, you do.">
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <CountStat label="Approved within the budget" value={formatMoney(s.cash.within_plan)} />
                <CountStat label="Approved outside the budget" value={formatMoney(s.cash.outside_plan)} />
                <CountStat label={`Waiting for you (${s.cash.waiting.count})`} value={formatMoney(s.cash.waiting.amount)} warn={s.cash.waiting.count > 0} />
                <CountStat label="Released" value={formatMoney(s.cash.released)} />
                <CountStat label="Receipts verified" value={formatMoney(s.cash.verified)} />
                <CountStat label="Change returned" value={formatMoney(s.cash.returned)} />
                {/* INV-17: the unexplained balance is always shown, highlighted when above zero. */}
                <CountStat
                  label={
                    <>
                      {isPositiveMoney(s.cash.unexplained) ? <TriangleAlertIcon aria-hidden="true" className="size-3.5" /> : null}
                      Still to explain
                    </>
                  }
                  value={formatMoney(s.cash.unexplained)}
                  warn={isPositiveMoney(s.cash.unexplained)}
                />
              </dl>
            </SectionCard>
          </div>

          <SectionCard title="Output" icon={FactoryIcon} description="The plan, the gate guard's trip estimate and what was measured, side by side (never added together).">
            <FigureRow
              label="Tonnes"
              items={[
                { label: "Expected tonnes (plan)", value: s.output.expected_t },
                { label: "Stockpile from trip counts", value: s.output.stockpile_t },
                { label: "Stockpiled (measured)", value: measured(s.output.stages.find((x) => x.stage === "stockpiled"), "stockpiled") },
              ]}
            />
            <FigureRow
              label="Gold"
              items={[
                { label: "Expected gold (plan)", value: s.output.expected_gold_g },
                { label: "Gold recovered (measured)", value: measured(s.output.stages.find((x) => x.stage === "gold_recovered"), "gold") },
              ]}
            />
          </SectionCard>

          <SectionCard title="Each stage by section" icon={FactoryIcon} description="Every stage on its own; a stage nobody recorded says so. The camera never counts gold.">
            <div className="overflow-x-auto">
              <Table aria-label="Each stage by section">
                <TableHeader>
                  <TableRow>
                    <TableHead>Section</TableHead>
                    {s.output.stages.map((st) => (
                      <TableHead key={st.stage} className="text-right">
                        {STAGE_LABELS[st.stage]} ({st.unit})
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {s.output.by_section.map((sec) => (
                    <TableRow key={sec.section}>
                      <TableHead scope="row">{sec.section}</TableHead>
                      {sec.stages.map((st) => (
                        <TableCell key={st.stage} className="tabular text-right">
                          {st.quantity === null ? <span className="text-muted-foreground">Not recorded</span> : st.quantity}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                  <TableRow className="font-semibold">
                    <TableHead scope="row">Whole site</TableHead>
                    {s.output.stages.map((st) => (
                      <TableCell key={st.stage} className="tabular text-right">
                        {st.quantity === null ? <span className="text-muted-foreground">Not recorded</span> : st.quantity}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-3">
            <SectionCard title="Problems by section" icon={TriangleAlertIcon} to="/problems" linkLabel="Problems by section: open the problem reports">
              {s.problems.length === 0 ? (
                <p className="text-sm text-muted-foreground">No problem reported in the period.</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {s.problems.map((p) => (
                    <li key={p.section?.id ?? "site"} className="flex flex-wrap justify-between gap-2">
                      <span className="font-medium">{p.section?.name ?? "Site-wide"}</span>
                      <span>
                        {p.open} open{p.critical_open > 0 ? ` (${p.critical_open} critical)` : ""} · {p.resolved} resolved
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
            <SectionCard title="Attendance" icon={UsersIcon} description="Marks on the period's shifts.">
              <dl className="grid grid-cols-4 gap-3">
                <CountStat label="Present" value={s.attendance.present} />
                <CountStat label="Late" value={s.attendance.late} />
                <CountStat label="Absent" value={s.attendance.absent} />
                <CountStat label="On leave" value={s.attendance.leave} />
              </dl>
            </SectionCard>
            <SectionCard title="Who ran each machine" icon={TruckIcon} to={`/machines?date=${machinesDay(period)}`} linkLabel="Who ran each machine: open the machines">
              <p className="text-sm">Each machine of a day: the operator or driver, hours, fuel and output.</p>
            </SectionCard>
          </div>

          {s.cash.categories.some((c) => c.budget !== null) ? (
            <p className="text-xs text-muted-foreground">
              Budget lines in the period: {s.cash.categories.filter((c) => c.budget).map((c) => `${BUDGET_CATEGORY_LABELS[c.category]} ${c.budget ? formatMoney(c.budget) : ""}`).join(" · ")}
            </p>
          ) : null}
          {s.notes.length > 0 ? (
            <ul aria-label="Notes" className="list-disc pl-5 text-xs text-muted-foreground">
              {s.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
