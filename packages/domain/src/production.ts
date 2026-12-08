import type { MaterialStage, MaterialUnit, ProductionFunnel } from "@mine360/schemas";

/** Plain names for each stage. The camera never counts gold, so no stage says "camera" (INV-16). */
export const STAGE_LABELS: Record<MaterialStage, string> = {
  excavated: "Excavated",
  loaded_to_tipper: "Loaded to tippers",
  stockpiled: "Stockpiled",
  plant_fed: "Fed to the plant",
  processed: "Processed",
  gold_recovered: "Gold recovered",
};

export interface FunnelStageRow {
  type: "stage";
  stage: MaterialStage;
  label: string;
  /** null = nothing recorded for the period (shown as "Not recorded", never 0). */
  quantity: number | null;
  unit: MaterialUnit;
}

export interface FunnelGapRow {
  type: "gap";
  from: MaterialStage;
  to: MaterialStage;
  /**
   * "none": both stages agree. "less" / "more": the later stage recorded less / more than the
   * earlier one and someone must explain why. "unknown": one of the two was not recorded.
   */
  kind: "none" | "less" | "more" | "unknown";
  /** Size of the difference in the stages' unit; null when it cannot be compared. */
  difference: number | null;
  unit: MaterialUnit;
  needsExplanation: boolean;
}

export type FunnelRow = FunnelStageRow | FunnelGapRow;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The funnel as display rows: each stage as the server recorded it, with a gap row between two
 * consecutive stages in the same unit (t → t). Gold (g) is never compared with tonnes. This only
 * compares two figures the server returned; it never fills in a missing stage.
 */
export function funnelRows(funnel: Pick<ProductionFunnel, "stages">): FunnelRow[] {
  const rows: FunnelRow[] = [];
  funnel.stages.forEach((s, i) => {
    const previous = i > 0 ? funnel.stages[i - 1] : undefined;
    if (previous && previous.unit === s.unit) {
      const known = previous.quantity !== null && s.quantity !== null;
      const diff = known ? round2((previous.quantity ?? 0) - (s.quantity ?? 0)) : null;
      const kind: FunnelGapRow["kind"] = diff === null ? "unknown" : diff === 0 ? "none" : diff > 0 ? "less" : "more";
      rows.push({
        type: "gap",
        from: previous.stage,
        to: s.stage,
        kind,
        difference: diff === null ? null : Math.abs(diff),
        unit: s.unit,
        needsExplanation: kind !== "none",
      });
    }
    rows.push({ type: "stage", stage: s.stage, label: STAGE_LABELS[s.stage], quantity: s.quantity, unit: s.unit });
  });
  return rows;
}
