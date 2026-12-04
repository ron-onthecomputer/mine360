/** Pure builders from store samples / API data to the GeoJSON the map layers draw. */
import { formatDuration } from "@mine360/domain";
import type { Geofence, TrackPoint, VehicleState } from "@mine360/schemas";
import { GEOFENCE_KIND_STYLES, VEHICLE_KINDS, type VehicleKind } from "@mine360/ui";
import { VEHICLE_STATES } from "@mine360/schemas";
import type { Feature, FeatureCollection, LineString, Point } from "geojson";
import { HISTORY_MS, type HistoryPoint, type VehicleSample } from "../live/positions-store";

export interface VehicleFilter {
  kinds: ReadonlySet<VehicleKind>;
  states: ReadonlySet<VehicleState>;
}

export const SHOW_ALL: VehicleFilter = { kinds: new Set(VEHICLE_KINDS), states: new Set(VEHICLE_STATES) };

/**
 * Whether a vehicle is drawn. `allowedIds` limits a view to some machines (a supervisor's
 * sections); null means the whole site.
 */
export function isVisible(v: VehicleSample, filter: VehicleFilter, allowedIds: ReadonlySet<string> | null): boolean {
  if (allowedIds && !allowedIds.has(v.id)) return false;
  return filter.kinds.has(v.kind) && filter.states.has(v.state);
}

export const spriteImageId = (kind: VehicleKind, state: VehicleState) => `m360-vehicle-${kind}-${state}`;

/** "last seen 12 min ago". */
export function lastSeenText(v: Pick<VehicleSample, "lastSeenMs">, nowMs: number): string {
  return `last seen ${formatDuration(Math.max(0, (nowMs - v.lastSeenMs) / 1000))} ago`;
}

/** Map label under the marker: the code, plus "last seen …" when the tracker is silent. */
export function vehicleLabel(v: VehicleSample, nowMs: number): string {
  return v.stale ? `${v.code} · ${lastSeenText(v, nowMs)}` : v.code;
}

export interface VehicleFeatureProps {
  id: string;
  code: string;
  /** Marker image: machine type × state. */
  sprite: string;
  heading: number;
  /** Shows the heading arrow. */
  moving: boolean;
  /** Faded when stale. */
  opacity: number;
  label: string;
  selected: boolean;
  /** Draw order: stale under live, selected on top. */
  sortKey: number;
}

export function vehicleFeatures(
  samples: readonly VehicleSample[],
  options: { nowMs: number; selectedId: string | null },
): FeatureCollection<Point, VehicleFeatureProps> {
  return {
    type: "FeatureCollection",
    features: samples.map((v): Feature<Point, VehicleFeatureProps> => {
      const selected = v.id === options.selectedId;
      return {
        type: "Feature",
        id: v.id,
        geometry: { type: "Point", coordinates: [v.lon, v.lat] },
        properties: {
          id: v.id,
          code: v.code,
          sprite: spriteImageId(v.kind, v.state),
          heading: Math.round(v.heading * 10) / 10,
          moving: v.moving && !v.stale,
          opacity: v.stale ? 0.45 : 1,
          label: vehicleLabel(v, options.nowMs),
          selected,
          sortKey: selected ? 2 : v.stale ? 0 : 1,
        },
      };
    }),
  };
}

export const EMPTY_COLLECTION: FeatureCollection = { type: "FeatureCollection", features: [] };

/**
 * The selected vehicle's last 15 minutes: server track (from before the page opened) merged
 * with fixes received live, ending at the drawn position. Times are server times.
 */
export function trailFeature(
  serverTrack: readonly TrackPoint[] | undefined,
  liveHistory: readonly HistoryPoint[],
  head: { lat: number; lon: number } | null,
): FeatureCollection<LineString> {
  const points = new Map<number, [number, number]>();
  for (const p of serverTrack ?? []) {
    const ts = Date.parse(p.ts);
    if (!Number.isNaN(ts)) points.set(ts, [p.lon, p.lat]);
  }
  for (const p of liveHistory) points.set(p.tsMs, [p.lon, p.lat]);
  const times = [...points.keys()].sort((a, b) => a - b);
  const newest = times[times.length - 1] ?? 0;
  const coordinates = times.filter((t) => t >= newest - HISTORY_MS).map((t) => points.get(t) as [number, number]);
  if (head) coordinates.push([head.lon, head.lat]);
  if (coordinates.length < 2) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } }],
  };
}

export interface GeofenceFeatureProps {
  id: string;
  name: string;
  kind: Geofence["kind"];
  colour: string;
  dashed: boolean;
}

export function geofenceFeatures(geofences: readonly Geofence[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: geofences.map((g) => {
      const style = GEOFENCE_KIND_STYLES[g.kind];
      const properties: GeofenceFeatureProps = { id: g.id, name: g.name, kind: g.kind, colour: style.colour, dashed: style.dashed };
      return { type: "Feature", id: g.id, properties, geometry: g.geojson as unknown as Feature["geometry"] };
    }),
  };
}

type LngLatBounds = [[number, number], [number, number]];

function collect(value: unknown, out: number[][]): void {
  if (Array.isArray(value)) {
    if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") out.push(value as number[]);
    else for (const v of value) collect(v, out);
  }
}

/** Bounding box [[west, south], [east, north]] of geofences and/or points, or null if empty. */
export function boundsOf(geofences: readonly Geofence[], points: readonly { lat: number; lon: number }[] = []): LngLatBounds | null {
  const coords: number[][] = points.map((p) => [p.lon, p.lat]);
  for (const g of geofences) collect((g.geojson as { coordinates?: unknown }).coordinates, coords);
  if (coords.length === 0) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [lon, lat] of coords) {
    if (lon === undefined || lat === undefined) continue;
    w = Math.min(w, lon);
    e = Math.max(e, lon);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  return [
    [w, s],
    [e, n],
  ];
}
