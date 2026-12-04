import type { Shift, ShiftKind } from "@mine360/schemas";
import { formatHarare, harareToday } from "./format";

export const SHIFT_KIND_LABELS: Record<ShiftKind, string> = { day: "Day shift", night: "Night shift" };

/** "Day shift · 06:00–18:00". */
export function shiftLabel(shift: Pick<Shift, "kind" | "starts_at" | "ends_at">): string {
  return `${SHIFT_KIND_LABELS[shift.kind]} · ${formatHarare(shift.starts_at, "time")}–${formatHarare(shift.ends_at, "time")}`;
}

/** The shift running now; else today's day shift; else any shift dated today (ADD-10). */
export function currentShift(shifts: readonly Shift[], now: Date = new Date()): Shift | null {
  const at = now.toISOString();
  const running = shifts.find((s) => s.starts_at <= at && at < s.ends_at);
  return running ?? shiftOnDate(shifts, harareToday(now));
}

/** A date's shift for day-based views: the day shift first. */
export function shiftOnDate(shifts: readonly Shift[], date: string): Shift | null {
  const onDate = shifts.filter((s) => s.date === date);
  return onDate.find((s) => s.kind === "day") ?? onDate[0] ?? null;
}
