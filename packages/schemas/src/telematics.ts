import { z } from "zod";
import { Id, IsoDateTime, Latitude, Longitude, PeriodParams } from "./common";
import { VehicleState } from "./enums";

/** Live vehicle position pushed over the positions WebSocket. */
export const LivePosition = z.object({
  type: z.literal("position"),
  equipment_id: Id,
  code: z.string(),
  category: z.string(),
  lat: Latitude,
  lon: Longitude,
  heading_deg: z.number().min(0).max(360),
  speed_kmh: z.number().nonnegative(),
  state: VehicleState,
  operator_name: z.string().nullish(),
  state_since: IsoDateTime,
  ts: IsoDateTime,
});
export type LivePosition = z.infer<typeof LivePosition>;

/** First message after connecting: the current position of every vehicle. */
export const PositionsSnapshotMessage = z.object({
  type: z.literal("snapshot"),
  items: z.array(LivePosition),
});
export type PositionsSnapshotMessage = z.infer<typeof PositionsSnapshotMessage>;

/** Any message on WS {VITE_WS_URL}/ws/sites/{site_id}/positions?token= */
export const PositionsMessage = z.discriminatedUnion("type", [PositionsSnapshotMessage, LivePosition]);
export type PositionsMessage = z.infer<typeof PositionsMessage>;

/** Parses one raw WebSocket frame. Returns null for malformed frames instead of throwing. */
export function parsePositionsMessage(raw: string): PositionsMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = PositionsMessage.safeParse(data);
  return result.success ? result.data : null;
}

export const GEOFENCE_KINDS = ["base_camp", "work_area", "wash_plant", "fuel_bay", "stockpile", "no_go"] as const;
export const GeofenceKind = z.enum(GEOFENCE_KINDS);
export type GeofenceKind = z.infer<typeof GeofenceKind>;

/** GeoJSON geometry (validated only for its `type`; coordinates are passed to MapLibre as-is). */
export const GeoJsonGeometry = z.looseObject({ type: z.string() });
export type GeoJsonGeometry = z.infer<typeof GeoJsonGeometry>;

export const Geofence = z.object({
  id: Id,
  name: z.string(),
  kind: GeofenceKind,
  geojson: GeoJsonGeometry,
});
export type Geofence = z.infer<typeof Geofence>;

/** GET /equipment/{id}/track?from=&to= */
export const TrackPoint = z.object({ lat: Latitude, lon: Longitude, ts: IsoDateTime });
export type TrackPoint = z.infer<typeof TrackPoint>;
export const Track = z.array(TrackPoint);
export type Track = z.infer<typeof Track>;

export const TrackParams = PeriodParams;
export type TrackParams = z.infer<typeof TrackParams>;
