import { formatDuration } from "@mine360/domain";
import { cn, VEHICLE_KIND_LABELS, VehicleIcon, VehicleStateLabel } from "@mine360/ui";
import { lastSeenText } from "../layers/features";
import type { VehicleSample } from "../live/positions-store";

export interface VehicleListProps {
  vehicles: readonly VehicleSample[];
  nowMs: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  className?: string;
}

/**
 * Every visible machine as a button: the keyboard and screen-reader way to the same details as
 * clicking a sprite on the map.
 */
export function VehicleList({ vehicles, nowMs, selectedId, onSelect, className }: VehicleListProps) {
  const sorted = [...vehicles].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  return (
    <ul aria-label="Machines on the map" className={cn("flex flex-col gap-1", className)}>
      {sorted.map((v) => {
        const detail = v.stale
          ? lastSeenText(v, nowMs)
          : `${formatDuration(Math.max(0, (nowMs - v.stateSinceMs) / 1000))}${v.speedKmh > 0 ? ` · ${v.speedKmh.toFixed(0)} km/h` : ""}`;
        return (
          <li key={v.id}>
            <button
              type="button"
              aria-pressed={v.id === selectedId}
              onClick={() => onSelect(v.id)}
              className={cn(
                "flex min-h-11 w-full items-center gap-3 rounded-xl px-2 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring aria-pressed:bg-accent-blue-soft aria-pressed:text-accent-blue-soft-foreground",
                v.stale && "text-muted-foreground",
              )}
            >
              <VehicleIcon kind={v.kind} state={v.state} className={cn("size-9", v.stale && "opacity-50")} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-mono font-semibold text-foreground">
                  {v.code}
                  <span className="sr-only">, {VEHICLE_KIND_LABELS[v.kind]},</span>
                </span>
                <span className="truncate text-xs text-muted-foreground">{v.operatorName ?? "Operator not reported"}</span>
              </span>
              <span className="flex flex-col items-end gap-0.5 text-right">
                <VehicleStateLabel state={v.state} className="text-sm" />
                <span className="text-xs tabular-nums text-muted-foreground">{detail}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
