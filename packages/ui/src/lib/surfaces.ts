import { cn } from "./utils";

/**
 * Surfaces for page markup (MASTER.md v2 §4): pages pick a surface by name and never spell out
 * colour, radius or shadow classes themselves.
 * - card: a rounded floating card (the page's sections).
 * - list: a rounded card holding a divided list or table (no padding).
 * - well: a square inset area inside a card (sub-forms, list rows, data tiles).
 * - dashed: a rounded placeholder (not configured yet, calibration needed).
 */
const SURFACE = {
  card: "rounded-2xl bg-card p-5 text-card-foreground shadow-card ring-1 ring-border touch:p-4",
  list: "overflow-hidden bg-card text-card-foreground shadow-card ring-1 ring-border divide-y divide-border",
  well: "bg-muted p-3 ring-1 ring-border ring-inset",
  dashed:
    "rounded-2xl border border-dashed border-input bg-card p-5 text-card-foreground touch:p-4",
} as const;

export type SurfaceVariant = keyof typeof SURFACE;

export function panelClass(
  variant: SurfaceVariant = "card",
  className?: string,
): string {
  return cn(SURFACE[variant], className);
}

/** A soft status fill for a surface or a cell; always pair it with an icon or word. */
export function toneClass(
  tone: "danger" | "warning" | "info" | "success",
): string {
  return {
    danger: "bg-danger-soft text-danger-soft-foreground ring-destructive/40",
    warning: "bg-warning-soft text-warning-soft-foreground ring-warning/40",
    info: "bg-info-soft text-info-soft-foreground ring-info/40",
    success: "bg-success-soft text-success-soft-foreground ring-success/40",
  }[tone];
}

/** Marks the surface the user arrived at (e.g. ?request=… deep links). */
export const HIGHLIGHT_CLASS = "ring-2 ring-ring";

/** A card that needs a look (e.g. a clock-in that disagrees with the mark); pair it with a word. */
export const ATTENTION_RING_CLASS = "ring-2 ring-warning";

/** An option tile for a radio or checkbox (label wrapping the control): square, selected = blue-soft + bold. */
export const CHOICE_TILE_CLASS =
  "flex min-h-control w-full cursor-pointer items-center gap-3 border border-input bg-card px-3 has-data-checked:border-accent-blue has-data-checked:bg-accent-blue-soft has-data-checked:font-semibold has-data-checked:text-accent-blue-soft-foreground";

/** A large tile that is a link or an action (quick actions, More): square, on a card surface. */
export const ACTION_TILE_CLASS =
  "flex min-h-control-lg items-center gap-3 bg-card px-4 py-3 font-medium text-card-foreground shadow-card ring-1 ring-border outline-none transition-colors duration-150 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring motion-reduce:transition-none";

/** A photo thumbnail (evidence, receipts). */
export const MEDIA_CLASS = "rounded-xl object-cover ring-1 ring-border";

/** An inline status note (role="note"): soft fill, a status bar on the left, never colour alone. */
export function noteClass(
  tone: "danger" | "warning" | "info" | "success",
): string {
  const bar = {
    danger: "border-l-destructive",
    warning: "border-l-warning",
    info: "border-l-info",
    success: "border-l-success",
  }[tone];
  return cn(toneClass(tone), "border-l-4 px-3 py-2", bar);
}
