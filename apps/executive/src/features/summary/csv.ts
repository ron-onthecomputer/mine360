import { formatMoney, formatQty, harareLocalToIso, STAGE_LABELS } from "@mine360/domain";
import type { ExecutiveSummary, StageTotal } from "@mine360/schemas";
import type { CsvColumn } from "@mine360/ui";
import type { ExecutivePeriod } from "../shared/period";

const tpl = (n: number | null) => (n === null ? "Not known" : `${n} t/L`);
const stageText = (s: StageTotal) => (s.quantity === null ? "Not recorded" : (formatQty(s.quantity, s.unit) ?? "—"));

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


/** The CSV export of a period's summary (INV-26: the period and any limit go in the first rows). */
export function summaryCsv(s: ExecutiveSummary, period: ExecutivePeriod) {
  return {
    name: `mine360-executive-${period.view}-${period.from}`,
    options: {
      title: "Mine360 executive summary",
      period: { from: harareLocalToIso(`${period.from}T00:00`), to: harareLocalToIso(`${period.to}T00:00`) },
      limitApplied: null,
      columns: CSV,
      rows: csvRows(s),
    },
  };
}
