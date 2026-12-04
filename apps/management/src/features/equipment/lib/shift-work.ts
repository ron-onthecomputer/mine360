import { deploymentTimes, formatHarare, formatMissing, formatQty, sourceText, type DeploymentTimes } from "@mine360/domain";
import type { DeploymentEvent, EstimateValue } from "@mine360/schemas";
import type { DayDeploymentRow } from "../../shared/hooks/use-day-deployments";

export interface ShiftWorkRow extends DayDeploymentRow {
  times: DeploymentTimes | null;
  sectionName: string;
}

const time = (e: DeploymentEvent | null | undefined) => (e ? formatHarare(e.occurred_at, "time") : "");
const withSource = (e: DeploymentEvent | null | undefined) => (e ? `${time(e)} (${sourceText(e)})` : "");

/** The measured output, or why there is none (INV-10: never 0, never the estimate). */
export function measuredText(row: ShiftWorkRow): string {
  const measured = row.estimates?.output.measured_t;
  if (measured?.available && measured.value !== null) return formatQty(measured.value, "t") ?? "";
  if (!row.times?.finished) return "Not finished yet";
  const m = (row.times.finished.payload as { measurement?: { status?: string; reason_if_missing?: string | null } }).measurement;
  if (m?.status === "not_yet_available") return formatMissing(m.reason_if_missing ? `not yet available: ${m.reason_if_missing}` : "not yet available");
  return formatMissing(m?.reason_if_missing);
}

export function estimateText(value: EstimateValue | null | undefined): string {
  if (!value?.available || value.value === null) return "Not available";
  return formatQty(value.value, value.unit) ?? "Not available";
}

export function pauseText(times: DeploymentTimes | null): string {
  if (!times || times.pauses.length === 0) return "";
  return times.pauses
    .map((p) => `${time(p.started)}–${p.resumed ? time(p.resumed) : "open"}${p.reason ? ` ${p.reason}` : ""}${p.engineRunning === null ? "" : p.engineRunning ? " (engine on)" : " (engine off)"}`)
    .join("; ");
}

/** CSV columns for the day's shift work (each time and source in its own column, INV-01/02). */
export function shiftWorkCsvColumns() {
  return [
    { header: "Machine", value: (r: ShiftWorkRow) => r.deployment.primary_equipment.code },
    { header: "Operator", value: (r: ShiftWorkRow) => r.deployment.operator.name },
    { header: "Section", value: (r: ShiftWorkRow) => r.sectionName },
    { header: "Status", value: (r: ShiftWorkRow) => r.deployment.status },
    { header: "Released", value: (r: ShiftWorkRow) => withSource(r.times?.released) },
    { header: "Departed (all sources)", value: (r: ShiftWorkRow) => r.times?.departures.map(withSource).join("; ") ?? "" },
    { header: "Work started", value: (r: ShiftWorkRow) => withSource(r.times?.workStarted) },
    { header: "Pauses", value: (r: ShiftWorkRow) => pauseText(r.times) },
    { header: "Finished", value: (r: ShiftWorkRow) => withSource(r.times?.finished) },
    { header: "Returned (all sources)", value: (r: ShiftWorkRow) => r.times?.returned.map(withSource).join("; ") ?? "" },
    { header: "Fuel expected (L, estimate)", value: (r: ShiftWorkRow) => estimateText(r.estimates?.fuel.total_l) },
    { header: "Fuel remaining at return (L, estimate)", value: (r: ShiftWorkRow) => estimateText(r.estimates?.fuel.remaining_after_return_l) },
    { header: "Output expected (t)", value: (r: ShiftWorkRow) => estimateText(r.estimates?.output.expected_t) },
    {
      header: "Output camera estimate (t)",
      value: (r: ShiftWorkRow) => {
        const v = r.estimates?.output.camera_estimate_t;
        return `${estimateText(v)}${v?.simulated ? " (simulated)" : ""}`;
      },
    },
    { header: "Output measured (t)", value: (r: ShiftWorkRow) => measuredText(r) },
  ];
}

export function toShiftWorkRows(rows: readonly DayDeploymentRow[], sectionName: (id: string) => string): ShiftWorkRow[] {
  return rows.map((r) => ({ ...r, times: r.events ? deploymentTimes(r.events) : null, sectionName: sectionName(r.deployment.section_id) }));
}
