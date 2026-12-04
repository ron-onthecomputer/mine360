import type { Deployment, Equipment } from "@mine360/schemas";

export interface AllocationBar {
  deployment: Deployment;
  /** "primary" for the main machine, else the support role ("loader", "truck"…). */
  role: string;
  /** Position within the day, 0–100 % (clipped to the day). */
  leftPct: number;
  widthPct: number;
  /** Starts before or ends after this day. */
  clippedStart: boolean;
  clippedEnd: boolean;
}

export interface AllocationRow {
  equipment: Equipment;
  bars: AllocationBar[];
  /** Two bookings of this machine overlap (the server should have refused one, INV-06). */
  overlap: boolean;
}

/**
 * Lays out each machine's bookings for one day (planned start → planned finish) as bars.
 * Pure layout for display; cancelled deployments hold no booking.
 */
export function allocationRows(equipment: readonly Equipment[], deployments: readonly Deployment[], dayStartMs: number): AllocationRow[] {
  const dayEnd = dayStartMs + 24 * 3_600_000;
  const pct = (ms: number) => ((Math.min(Math.max(ms, dayStartMs), dayEnd) - dayStartMs) / (dayEnd - dayStartMs)) * 100;
  return [...equipment]
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
    .map((machine) => {
      const bars: AllocationBar[] = [];
      for (const d of deployments) {
        if (d.status === "cancelled") continue;
        const role =
          d.primary_equipment.id === machine.id ? "primary" : (d.support_equipment.find((s) => s.id === machine.id)?.role ?? null);
        if (!role) continue;
        const start = Date.parse(d.planned_start_at);
        const end = Date.parse(d.planned_finish_at);
        if (end <= dayStartMs || start >= dayEnd) continue;
        const left = pct(start);
        bars.push({
          deployment: d,
          role,
          leftPct: left,
          widthPct: Math.max(0.8, pct(end) - left),
          clippedStart: start < dayStartMs,
          clippedEnd: end > dayEnd,
        });
      }
      bars.sort((a, b) => a.leftPct - b.leftPct);
      const overlap = bars.some((b, i) => i > 0 && b.leftPct < (bars[i - 1]?.leftPct ?? 0) + (bars[i - 1]?.widthPct ?? 0) - 0.01);
      return { equipment: machine, bars, overlap };
    });
}
