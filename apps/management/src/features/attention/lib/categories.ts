import type { AttentionItem, Equipment, Section } from "@mine360/schemas";

/** The Attention Centre's category filter. A display grouping of the server's alert kinds. */
export const ATTENTION_CATEGORIES = {
  safety: "Safety",
  machines: "Machines",
  fuel: "Fuel",
  cash: "Cash",
  cameras: "Cameras and trackers",
  people: "People and requests",
  production: "Production",
  other: "Other",
} as const;
export type AttentionCategory = keyof typeof ATTENTION_CATEGORIES;

const BY_KIND: Record<string, AttentionCategory> = {
  breakdown: "machines",
  late_departure: "machines",
  departure_unconfirmed: "machines",
  unconfirmed_driver: "machines",
  machine_not_returned: "machines",
  inspection_defects: "machines",
  pause_long: "machines",
  slow_work: "machines",
  problem_report: "machines",
  problem_seen: "machines",
  problem_resolved: "machines",
  tank_mismatch: "machines",
  delay_note: "machines",
  count_adjustment: "fuel",
  invoice: "cash",
  unexplained_cash: "cash",
  scoop_cycle: "cameras",
  attendance_unmarked: "people",
  checklist_concern: "people",
  measurement_missing: "production",
  measurement_pending: "production",
};

/** Which category an alert kind belongs to; unknown kinds fall back by name, then to "Other". */
export function attentionCategory(kind: string): AttentionCategory {
  const known = BY_KIND[kind];
  if (known) return known;
  if (kind.startsWith("safety") || kind.includes("no_go") || kind.includes("geofence")) return "safety";
  if (kind.includes("fuel")) return "fuel";
  if (kind.includes("cash") || kind.includes("budget") || kind.includes("receipt")) return "cash";
  if (kind.includes("camera") || kind.includes("tracker") || kind.includes("device")) return "cameras";
  if (kind.startsWith("crew") || kind.startsWith("shift_request") || kind.startsWith("handover") || kind.includes("attendance")) return "people";
  return "other";
}

/**
 * The "Equipment / area" cell: the machine codes the alert names (as the server's own scoping
 * does) and its section (by id, else named in the text), else site-wide. A display lookup.
 */
export function attentionSubject(item: AttentionItem, equipment: readonly Pick<Equipment, "code">[], sections: readonly Pick<Section, "id" | "name">[]): string {
  const text = `${item.title} ${item.detail}`;
  const codes = equipment.map((e) => e.code).filter((code) => text.includes(code));
  const section = (item.section_id ? sections.find((s) => s.id === item.section_id) : sections.find((s) => text.includes(s.name)))?.name;
  if (codes.length > 0) return section ? `${codes.join(", ")} / ${section}` : codes.join(", ");
  return section ?? "Site-wide";
}
