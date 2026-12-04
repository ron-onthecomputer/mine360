import type { EstimateKind, EstimateValue } from "@mine360/schemas";
import { EstimateBadge, SimulatedBadge } from "@mine360/ui";
import { estimateText } from "../lib/shift-work";

/** A server figure with its kind (INV-11): never merged with another kind of figure. */
export function FigureCell({ value, kind, missing }: { value: EstimateValue | null | undefined; kind: EstimateKind; missing?: string }) {
  const text = estimateText(value);
  const available = text !== "Not available";
  return (
    <span className="flex flex-col items-end gap-1">
      <span className={available ? "font-semibold tabular-nums" : "text-sm text-muted-foreground"}>{available ? text : (missing ?? text)}</span>
      <EstimateBadge kind={value?.kind ?? kind} />
      {value?.simulated ? <SimulatedBadge /> : null}
    </span>
  );
}
