import { formatHarare } from "@mine360/domain";
import type { CorrectionValue } from "@mine360/schemas";

/** Readable names for the fields the server lets people correct. */
export const CORRECTION_FIELD_LABELS: Record<string, string> = {
  occurred_at: "Time",
  one_way_distance_km: "One-way distance (km)",
  planned_working_h: "Planned working (h)",
  planned_idle_h: "Planned idle (h)",
  fuel_at_release_l: "Fuel at release (L)",
  fuel_check_method: "Fuel check method",
  support_unavailable_reason: "Why support is unavailable",
  supervisor_expected_t: "Expected output (t)",
  quantity: "Quantity",
  method: "Method",
  reporting_period: "Reporting period",
  from_section: "From section",
  to_section: "To section",
  litres: "Litres (L)",
  evidence: "Evidence",
};

export const TARGET_WORDS: Record<string, string> = {
  deployment: "Deployment",
  deployment_event: "Deployment time",
  material_record: "Production record",
  fuel_movement: "Fuel record",
};

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** A corrected value as people read it: times in Harare, empty as "None". */
export function formatCorrectionValue(value: CorrectionValue): string {
  if (value === null || value === "") return "None";
  if (typeof value === "string" && ISO_RE.test(value)) return formatHarare(value, "smart");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}
