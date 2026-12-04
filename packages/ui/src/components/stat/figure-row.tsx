import type { EstimateValue } from "@mine360/schemas";
import { cn } from "../../lib/utils";
import { EstimateFigure } from "../operations";

export interface FigureRowItem {
  /** Accessible name of the tile, e.g. "Camera estimate". */
  label: string;
  value: EstimateValue;
  missingPrefix?: string;
}

const COLS: Record<number, string> = {
  1: "",
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
};

/**
 * Expected / camera estimate / GPS estimate / measured, side by side (INV-11), each with its kind
 * badge, unit and assumptions. It stacks on phones but never merges the values into one number.
 */
export function FigureRow({ items, label, className }: { items: FigureRowItem[]; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("grid grid-cols-1 gap-3", COLS[items.length] ?? "sm:grid-cols-2 lg:grid-cols-4", className)}>
      {items.map((item) => (
        <EstimateFigure key={item.label} label={item.label} value={item.value} missingPrefix={item.missingPrefix} />
      ))}
    </div>
  );
}
