/**
 * Live vehicle positions, kept outside React: WebSocket messages mutate this store directly and
 * the map reads it from a requestAnimationFrame loop, so no React render happens per message.
 *
 * Smooth movement: when a fix arrives the vehicle glides from where it is drawn now to the new fix
 * over one report interval. It never goes past the newest fix (no extrapolation), and a vehicle
 * whose tracker misses 2 intervals is shown as stale at its last known position.
 */
import type { LivePosition, VehicleState } from "@mine360/schemas";
import { vehicleKind, type VehicleKind } from "@mine360/ui";

/** Report interval assumed until two fixes of a vehicle have been seen (ms). */
export const DEFAULT_INTERVAL_MS = 5000;
/** A vehicle is stale after this many missed report intervals. */
export const STALE_AFTER_INTERVALS = 2;
/** Fixes kept per vehicle for the trail (ms). */
export const HISTORY_MS = 15 * 60_000;
/** A jump longer than this is drawn as a jump, not a glide (m). */
const TELEPORT_M = 1000;
const MIN_INTERVAL_MS = 500;
const MAX_INTERVAL_MS = 60_000;
/** Small allowance for network jitter before declaring a vehicle stale (ms). */
const STALE_GRACE_MS = 500;
const MAX_HISTORY_POINTS = 2000;

export interface HistoryPoint {
  lat: number;
  lon: number;
  /** Server time of the fix (ms since epoch). */
  tsMs: number;
}

interface Glide {
  fromLat: number;
  fromLon: number;
  fromHeading: number;
  /** Local time the glide started (ms since epoch). */
  startMs: number;
  durationMs: number;
}

interface Track {
  latest: LivePosition;
  latestTsMs: number;
  intervalMs: number;
  /** Whether a second fix has given a measured interval. */
  measured: boolean;
  glide: Glide | null;
  history: HistoryPoint[];
}

/** What the map and panels draw for one vehicle at one moment. */
export interface VehicleSample {
  id: string;
  code: string;
  category: string;
  kind: VehicleKind;
  lat: number;
  lon: number;
  heading: number;
  speedKmh: number;
  /** "stale" when the tracker has gone quiet (or the server says so), else the reported state. */
  state: VehicleState;
  /** The state in the last fix, before staleness is applied. */
  reportedState: VehicleState;
  stale: boolean;
  operatorName: string | null;
  /** Local time the reported state began (ms since epoch, clock-skew corrected). */
  stateSinceMs: number;
  /** Local time of the last fix (ms since epoch, clock-skew corrected). */
  lastSeenMs: number;
  /** Still gliding towards the latest fix. */
  moving: boolean;
}

const toRad = Math.PI / 180;

function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dy = (bLat - aLat) * 110_574;
  const dx = (bLon - aLon) * 111_320 * Math.cos(((aLat + bLat) / 2) * toRad);
  return Math.hypot(dx, dy);
}

/** Shortest-way interpolation between two compass headings. */
export function lerpHeading(from: number, to: number, f: number): number {
  const delta = ((((to - from) % 360) + 540) % 360) - 180;
  return (from + delta * f + 360) % 360;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export class LivePositionsStore {
  private tracks = new Map<string, Track>();
  /** Smallest (local receive time − server ts) seen: corrects clock skew and latency. */
  private offsetMs: number | null = null;
  private listeners = new Set<() => void>();
  /** Increases on every change of data (not on time passing). */
  version = 0;
  /** Messages that failed contract validation (shown to support staff, not end users). */
  invalidMessages = 0;
  /** When false, fixes are applied without gliding (prefers-reduced-motion). */
  smooth = true;

  /** Replaces the whole fleet with a snapshot (first message after every (re)connect). */
  replace(items: readonly LivePosition[], nowMs: number): void {
    const keep = new Set(items.map((p) => p.equipment_id));
    for (const id of [...this.tracks.keys()]) if (!keep.has(id)) this.tracks.delete(id);
    for (const item of items) this.ingest(item, nowMs, true);
    this.changed();
  }

  /** Applies one position delta. Older or duplicate fixes are ignored. */
  apply(position: LivePosition, nowMs: number): void {
    if (this.ingest(position, nowMs, false)) this.changed();
  }

  /** Glide between fixes (default) or jump straight to each fix (prefers-reduced-motion). */
  setSmooth(smooth: boolean): void {
    this.smooth = smooth;
  }

  clear(): void {
    this.tracks.clear();
    this.offsetMs = null;
    this.changed();
  }

  get size(): number {
    return this.tracks.size;
  }

  ids(): string[] {
    return [...this.tracks.keys()];
  }

  /** Subscribes to data changes (used for rare UI updates; the map polls in its frame loop). */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** All vehicles as they should be drawn at `nowMs`. */
  sample(nowMs: number): VehicleSample[] {
    const out: VehicleSample[] = [];
    for (const [id, track] of this.tracks) out.push(this.sampleTrack(id, track, nowMs));
    return out;
  }

  sampleOne(id: string, nowMs: number): VehicleSample | null {
    const track = this.tracks.get(id);
    return track ? this.sampleTrack(id, track, nowMs) : null;
  }

  /** Fixes of the last 15 minutes for one vehicle, oldest first. */
  history(id: string): readonly HistoryPoint[] {
    return this.tracks.get(id)?.history ?? [];
  }

  /** Server time → local time. */
  toLocalMs(serverMs: number): number {
    return serverMs + (this.offsetMs ?? 0);
  }

  /** Whether any vehicle is still gliding (the map can stop redrawing when nothing moves). */
  isAnimating(nowMs: number): boolean {
    for (const track of this.tracks.values()) {
      if (track.glide && nowMs < track.glide.startMs + track.glide.durationMs) return true;
    }
    return false;
  }

  /* ---------------------------------------------------------------------------------------- */

  private changed() {
    this.version += 1;
    for (const listener of [...this.listeners]) listener();
  }

  private ingest(position: LivePosition, nowMs: number, fromSnapshot: boolean): boolean {
    const tsMs = Date.parse(position.ts);
    if (Number.isNaN(tsMs)) return false;
    const offset = nowMs - tsMs;
    this.offsetMs = this.offsetMs === null ? offset : Math.min(this.offsetMs, offset);

    const existing = this.tracks.get(position.equipment_id);
    if (!existing) {
      this.tracks.set(position.equipment_id, {
        latest: position,
        latestTsMs: tsMs,
        intervalMs: DEFAULT_INTERVAL_MS,
        measured: false,
        glide: null,
        history: [{ lat: position.lat, lon: position.lon, tsMs }],
      });
      return true;
    }
    if (tsMs < existing.latestTsMs) return false;
    if (tsMs === existing.latestTsMs) {
      // Same fix again (e.g. in a reconnect snapshot): only metadata such as state may change.
      existing.latest = { ...position, lat: existing.latest.lat, lon: existing.latest.lon };
      return fromSnapshot;
    }

    const delta = clamp(tsMs - existing.latestTsMs, MIN_INTERVAL_MS, MAX_INTERVAL_MS);
    // A gap of several intervals (missed reports) should not stretch the expected interval.
    existing.intervalMs = existing.measured ? Math.round(Math.min(delta, existing.intervalMs * 1.5) * 0.3 + existing.intervalMs * 0.7) : delta;
    existing.measured = true;

    const drawn = this.sampleTrack(position.equipment_id, existing, nowMs);
    const jump = distanceM(drawn.lat, drawn.lon, position.lat, position.lon);
    existing.glide =
      this.smooth && !drawn.stale && jump < TELEPORT_M
        ? { fromLat: drawn.lat, fromLon: drawn.lon, fromHeading: drawn.heading, startMs: nowMs, durationMs: existing.intervalMs }
        : null;
    existing.latest = position;
    existing.latestTsMs = tsMs;

    existing.history.push({ lat: position.lat, lon: position.lon, tsMs });
    const cutoff = tsMs - HISTORY_MS;
    let drop = 0;
    while (drop < existing.history.length && (existing.history[drop]?.tsMs ?? 0) < cutoff) drop += 1;
    if (existing.history.length - drop > MAX_HISTORY_POINTS) drop = existing.history.length - MAX_HISTORY_POINTS;
    if (drop > 0) existing.history.splice(0, drop);
    return true;
  }

  private sampleTrack(id: string, track: Track, nowMs: number): VehicleSample {
    const p = track.latest;
    let lat = p.lat;
    let lon = p.lon;
    let heading = p.heading_deg;
    let moving = false;
    const glide = track.glide;
    if (glide) {
      // f is clamped to [0, 1]: the drawn position never passes the newest fix.
      const f = clamp((nowMs - glide.startMs) / glide.durationMs, 0, 1);
      if (f < 1) {
        lat = glide.fromLat + (p.lat - glide.fromLat) * f;
        lon = glide.fromLon + (p.lon - glide.fromLon) * f;
        heading = lerpHeading(glide.fromHeading, p.heading_deg, f);
        moving = true;
      }
    }
    const lastSeenMs = this.toLocalMs(track.latestTsMs);
    const silentFor = nowMs - lastSeenMs;
    const stale = p.state === "stale" || silentFor > STALE_AFTER_INTERVALS * track.intervalMs + STALE_GRACE_MS;
    if (stale) {
      lat = p.lat;
      lon = p.lon;
      heading = p.heading_deg;
      moving = false;
    }
    const stateSince = Date.parse(p.state_since);
    return {
      id,
      code: p.code,
      category: p.category,
      kind: vehicleKind(p.category),
      lat,
      lon,
      heading,
      speedKmh: stale ? 0 : p.speed_kmh,
      state: stale ? "stale" : p.state,
      reportedState: p.state,
      stale,
      operatorName: p.operator_name ?? null,
      stateSinceMs: stale ? lastSeenMs : this.toLocalMs(Number.isNaN(stateSince) ? track.latestTsMs : stateSince),
      lastSeenMs,
      moving,
    };
  }
}
