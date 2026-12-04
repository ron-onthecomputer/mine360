import { VEHICLE_STATES, type VehicleState } from "@mine360/schemas";
import { Button, cn, VEHICLE_KIND_LABELS, VEHICLE_KINDS, VEHICLE_STATE_STYLES, VehicleIcon, VehicleStateIcon, type VehicleKind } from "@mine360/ui";
import { RotateCcwIcon } from "lucide-react";
import type { VehicleFilter } from "../layers/features";
import type { VehicleSample } from "../live/positions-store";

export interface MapFiltersProps {
  filter: VehicleFilter;
  onChange: (filter: VehicleFilter) => void;
  /** Vehicles in scope (before filtering), for the counts. */
  vehicles: readonly VehicleSample[];
  className?: string;
}

function toggle<T>(set: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

const chip =
  "h-control gap-2 px-3 aria-pressed:border-accent-blue aria-pressed:bg-accent-blue-soft aria-pressed:text-accent-blue-soft-foreground aria-[pressed=false]:text-muted-foreground";

/** Filter by machine type and state. Each chip is a toggle button (aria-pressed) with a count. */
export function MapFilters({ filter, onChange, vehicles, className }: MapFiltersProps) {
  const kindCount = (kind: VehicleKind) => vehicles.filter((v) => v.kind === kind).length;
  const stateCount = (state: VehicleState) => vehicles.filter((v) => v.state === state).length;
  const everything = filter.kinds.size === VEHICLE_KINDS.length && filter.states.size === VEHICLE_STATES.length;

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div role="group" aria-labelledby="map-filter-kind" className="flex flex-wrap items-center gap-2">
        <span id="map-filter-kind" className="w-16 text-sm font-semibold">
          Type
        </span>
        {VEHICLE_KINDS.map((kind) => {
          const on = filter.kinds.has(kind);
          return (
            <Button
              key={kind}
              type="button"
              variant="outline"
              aria-pressed={on}
              className={chip}
              onClick={() => onChange({ ...filter, kinds: toggle(filter.kinds, kind) })}
            >
              <VehicleIcon kind={kind} state={on ? "travelling" : "off"} className="size-6" />
              <span>{VEHICLE_KIND_LABELS[kind]}</span>
              <span className="tabular-nums text-muted-foreground">{kindCount(kind)}</span>
            </Button>
          );
        })}
      </div>
      <div role="group" aria-labelledby="map-filter-state" className="flex flex-wrap items-center gap-2">
        <span id="map-filter-state" className="w-16 text-sm font-semibold">
          State
        </span>
        {VEHICLE_STATES.map((state) => {
          const on = filter.states.has(state);
          return (
            <Button
              key={state}
              type="button"
              variant="outline"
              aria-pressed={on}
              className={chip}
              onClick={() => onChange({ ...filter, states: toggle(filter.states, state) })}
            >
              <VehicleStateIcon state={state} className={cn("size-4", !on && "grayscale")} />
              <span>{VEHICLE_STATE_STYLES[state].label}</span>
              <span className="tabular-nums text-muted-foreground">{stateCount(state)}</span>
            </Button>
          );
        })}
        {!everything && (
          <Button
            type="button"
            variant="ghost"
            className="h-control"
            onClick={() => onChange({ kinds: new Set(VEHICLE_KINDS), states: new Set(VEHICLE_STATES) })}
          >
            <RotateCcwIcon aria-hidden="true" />
            Show all
          </Button>
        )}
      </div>
    </div>
  );
}
