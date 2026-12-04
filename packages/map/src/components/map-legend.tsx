import { GEOFENCE_KINDS, VEHICLE_STATES } from "@mine360/schemas";
import {
  cn,
  GEOFENCE_KIND_STYLES,
  MAP_HIGHLIGHT_COLOUR,
  VEHICLE_KIND_LABELS,
  VEHICLE_KINDS,
  VEHICLE_STATE_STYLES,
  VehicleIcon,
  VehicleStateIcon,
} from "@mine360/ui";

/**
 * What the map symbols mean. Colours here are the same hex values the map paints with, shown as
 * swatches next to words (never colour alone).
 */
export function MapLegend({ className }: { className?: string }) {
  return (
    <section aria-labelledby="map-legend-title" className={cn("rounded-2xl bg-card p-5 shadow-card ring-1 ring-border", className)}>
      <h2 id="map-legend-title" className="text-sm font-medium">
        Legend
      </h2>
      <div className="mt-3 grid gap-6 md:grid-cols-3">
        <div>
          <h3 className="text-sm font-semibold">Machine state</h3>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {VEHICLE_STATES.map((state) => (
              <li key={state} className="flex items-start gap-2">
                <VehicleStateIcon state={state} className="mt-0.5" />
                <span>
                  <span className="font-medium">{VEHICLE_STATE_STYLES[state].label}</span>
                  <span className="text-muted-foreground"> — {VEHICLE_STATE_STYLES[state].description}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Machine type</h3>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {VEHICLE_KINDS.map((kind) => (
              <li key={kind} className="flex items-center gap-2">
                <VehicleIcon kind={kind} state="off" className="size-7" />
                {VEHICLE_KIND_LABELS[kind]}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            Each machine is a round icon: the ring and badge show its state, and a small arrow on the ring shows
            the way it is moving. A faded icon has no GPS signal and sits at its last known position.
          </p>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Areas</h3>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {GEOFENCE_KINDS.map((kind) => {
              const style = GEOFENCE_KIND_STYLES[kind];
              return (
                <li key={kind} className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="inline-block h-4 w-6 rounded-sm border-2"
                    style={{ borderColor: style.colour, borderStyle: style.dashed ? "dashed" : "solid", backgroundColor: `${style.colour}26` }}
                  />
                  {style.label}
                </li>
              );
            })}
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block h-1 w-6" style={{ backgroundColor: MAP_HIGHLIGHT_COLOUR }} />
              Trail of the selected machine (last 15 min)
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}
