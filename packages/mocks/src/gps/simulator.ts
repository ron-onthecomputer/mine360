/**
 * GPS route simulator (mock mode only, INV-25: the map labels this feed as simulated).
 *
 * Every vehicle follows a looping routine (itineraries.ts). A position is a pure function of
 * time, so the live feed, the snapshot and GET /equipment/{id}/track always agree. Trackers
 * report on a fixed grid (default every 5 s), each vehicle at its own offset.
 */
import type { LivePosition, TrackPoint, VehicleState } from "@mine360/schemas";
import { SEED_IDS } from "../seed";
import type { MockDb } from "../types";
import { bearing, lerp, metres, offset, round6, type Point } from "./geo";
import {
  excavatorRoutine,
  lightVehicleRoutine,
  loaderRoutine,
  pitHaulRoutine,
  shiftLegs,
  SILENT_TRACKER_AT,
  southPitRoutine,
  stockpileShuttleRoutine,
  type Leg,
  type Motion,
} from "./itineraries";

export interface GpsSimulatorOptions {
  /** Total vehicles. The six Riverbed machines come first; extra ones are generated (VITE_SIM_VEHICLES). */
  vehicles?: number;
  /** Tracker reporting interval in ms (default 5000). */
  intervalMs?: number;
}

export const DEFAULT_SIM_INTERVAL_MS = 5000;
/** TT 03's tracker went quiet this long before the simulator started (matches the seed's stale tracker). */
const SILENT_FOR_MS = 40 * 60_000;

/* ------------------------------------------------------------------------------------------ */
/* Compiled routines                                                                          */
/* ------------------------------------------------------------------------------------------ */

interface CompiledLeg {
  leg: Leg;
  startS: number;
  durationS: number;
  state: VehicleState;
  /** Drive legs: cumulative metres at each waypoint. */
  cumulative: number[];
  /** Stay legs: the heading the vehicle arrived with. */
  heading: number;
}

interface Routine {
  legs: CompiledLeg[];
  periodS: number;
}

function compile(legs: Leg[]): Routine {
  const compiled: CompiledLeg[] = [];
  let t = 0;
  for (const leg of legs) {
    if (leg.kind === "drive") {
      const cumulative = [0];
      for (let i = 1; i < leg.path.length; i += 1) {
        cumulative.push((cumulative[i - 1] ?? 0) + metres(leg.path[i - 1] as Point, leg.path[i] as Point));
      }
      const total = cumulative[cumulative.length - 1] ?? 0;
      const durationS = total / (leg.speedKmh / 3.6);
      compiled.push({ leg, startS: t, durationS, state: "travelling", cumulative, heading: 0 });
      t += durationS;
    } else {
      compiled.push({ leg, startS: t, durationS: leg.seconds, state: leg.state, cumulative: [], heading: 0 });
      t += leg.seconds;
    }
  }
  // A stay keeps the heading of the drive before it (cyclically).
  compiled.forEach((c, i) => {
    if (c.leg.kind !== "stay") return;
    for (let k = 1; k <= compiled.length; k += 1) {
      const prev = compiled[(i - k + compiled.length) % compiled.length];
      if (prev?.leg.kind === "drive") {
        const path = prev.leg.path;
        c.heading = bearing(path[path.length - 2] as Point, path[path.length - 1] as Point);
        break;
      }
    }
  });
  return { legs: compiled, periodS: t };
}

interface Kinematics {
  point: Point;
  heading: number;
  speedKmh: number;
  state: VehicleState;
  /** Seconds since the vehicle entered its current state. */
  inStateS: number;
}

function motionAt(at: Point, heading: number, motion: Motion | undefined, s: number): { point: Point; heading: number; speedKmh: number } {
  if (!motion) return { point: at, heading, speedKmh: 0 };
  const phase = (2 * Math.PI * s) / motion.cycleS;
  if (motion.type === "dig") {
    // Tracks stay put; the upper structure slews between the face and the truck.
    return { point: at, heading: (heading + motion.swingDeg * Math.sin(phase) + 360) % 360, speedKmh: 0 };
  }
  // Loader: forward into the pile, back out.
  const along = (motion.lengthM / 2) * Math.sin(phase);
  const rad = (heading * Math.PI) / 180;
  const speed = ((motion.lengthM / 2) * Math.abs(Math.cos(phase)) * (2 * Math.PI)) / motion.cycleS;
  return { point: offset(at, along * Math.sin(rad), along * Math.cos(rad)), heading, speedKmh: Math.round(speed * 3.6 * 10) / 10 };
}

function kinematics(routine: Routine, localS: number): Kinematics {
  const legs = routine.legs;
  let index = legs.findIndex((c) => localS < c.startS + c.durationS);
  if (index < 0) index = legs.length - 1;
  const current = legs[index] as CompiledLeg;
  const intoLeg = localS - current.startS;

  // Time in state: this leg plus earlier legs with the same state (wrapping around the loop).
  let inStateS = intoLeg;
  for (let k = 1; k < legs.length; k += 1) {
    const prev = legs[(index - k + legs.length) % legs.length] as CompiledLeg;
    if (prev.state !== current.state) break;
    inStateS += prev.durationS;
  }

  if (current.leg.kind === "drive") {
    const { path, speedKmh } = current.leg;
    const travelled = intoLeg * (speedKmh / 3.6);
    let seg = current.cumulative.findIndex((c) => c > travelled) - 1;
    if (seg < 0) seg = path.length - 2;
    const from = path[seg] as Point;
    const to = path[seg + 1] as Point;
    const segStart = current.cumulative[seg] ?? 0;
    const segLength = (current.cumulative[seg + 1] ?? segStart) - segStart;
    const f = segLength > 0 ? Math.min(1, (travelled - segStart) / segLength) : 1;
    return { point: lerp(from, to, f), heading: bearing(from, to), speedKmh, state: "travelling", inStateS };
  }
  const m = motionAt(current.leg.at, current.heading, current.leg.motion, intoLeg);
  return { ...m, state: current.state, inStateS };
}

/* ------------------------------------------------------------------------------------------ */
/* Fleet                                                                                      */
/* ------------------------------------------------------------------------------------------ */

export interface SimVehicle {
  equipmentId: string;
  code: string;
  category: string;
  operatorName: string | null;
  routine: Routine;
  /** Seconds added to the clock so vehicles on the same routine are at different points. */
  phaseS: number;
  /** Offset of this tracker's reporting grid within the interval (ms). */
  reportOffsetMs: number;
  /** A silent tracker reports nothing after this time (ms since epoch). */
  silentSinceMs?: number;
}

interface FleetEntry {
  equipmentId: string;
  fallbackCode: string;
  category: string;
  operatorName: string | null;
  legs: Leg[];
  phaseS: number;
  silent?: boolean;
}

const RIVERBED_FLEET: FleetEntry[] = [
  { equipmentId: SEED_IDS.ex01, fallbackCode: "EX 01", category: "excavator", operatorName: "Tinashe Dube", legs: excavatorRoutine(), phaseS: 3300 },
  { equipmentId: SEED_IDS.fl01, fallbackCode: "FL 01", category: "loader", operatorName: "Tafadzwa Chirwa", legs: loaderRoutine(), phaseS: 200 },
  { equipmentId: SEED_IDS.tt01, fallbackCode: "TT 01", category: "tipper", operatorName: "Kudakwashe Marufu", legs: pitHaulRoutine(), phaseS: 170 },
  { equipmentId: SEED_IDS.tt02, fallbackCode: "TT 02", category: "tipper", operatorName: "Rumbidzai Nyathi", legs: stockpileShuttleRoutine(), phaseS: 140 },
  { equipmentId: SEED_IDS.ex02, fallbackCode: "EX 02", category: "excavator", operatorName: "Tapiwa Mlambo", legs: southPitRoutine(), phaseS: 900 },
  { equipmentId: SEED_IDS.tt03, fallbackCode: "TT 03", category: "tipper", operatorName: "Nomsa Ndlovu", legs: southPitRoutine(), phaseS: 0, silent: true },
];

const GENERATED: { prefix: string; category: string; legs: () => Leg[] }[] = [
  { prefix: "TT", category: "tipper", legs: pitHaulRoutine },
  { prefix: "TT", category: "tipper", legs: stockpileShuttleRoutine },
  { prefix: "LV", category: "light_vehicle", legs: lightVehicleRoutine },
  { prefix: "FL", category: "loader", legs: loaderRoutine },
  { prefix: "EX", category: "excavator", legs: southPitRoutine },
];

/** Small deterministic hash → [0, 1). */
function unit(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function buildFleet(db: MockDb, total: number, intervalMs: number, startedAtMs: number): SimVehicle[] {
  const vehicles: SimVehicle[] = [];
  const report = (i: number) => Math.round((i * 997) % intervalMs);

  RIVERBED_FLEET.slice(0, Math.max(total, 0)).forEach((entry, i) => {
    const machine = db.equipment.find((e) => e.id === entry.equipmentId);
    const silentSinceMs = entry.silent
      ? Math.floor((startedAtMs - SILENT_FOR_MS - report(i)) / intervalMs) * intervalMs + report(i)
      : undefined;
    vehicles.push({
      equipmentId: entry.equipmentId,
      code: machine?.code ?? entry.fallbackCode,
      category: machine?.category ?? entry.category,
      operatorName: entry.operatorName,
      routine: compile(entry.silent ? [{ kind: "stay", at: SILENT_TRACKER_AT, seconds: 3600, state: "idle" }] : entry.legs),
      phaseS: entry.phaseS,
      reportOffsetMs: report(i),
      silentSinceMs,
    });
  });

  for (let i = RIVERBED_FLEET.length; i < total; i += 1) {
    const template = GENERATED[i % GENERATED.length] as (typeof GENERATED)[number];
    const number = String(i + 5).padStart(2, "0");
    const legs = shiftLegs(template.legs(), (unit(i) - 0.5) * 90, (unit(i + 101) - 0.5) * 90);
    const routine = compile(legs);
    vehicles.push({
      equipmentId: `sim_eq_${number}`,
      code: `${template.prefix} ${number}`,
      category: template.category,
      operatorName: `Simulated driver ${number}`,
      routine,
      phaseS: Math.round(unit(i + 7) * routine.periodS),
      reportOffsetMs: report(i),
    });
  }
  return vehicles;
}

/* ------------------------------------------------------------------------------------------ */
/* Simulator                                                                                  */
/* ------------------------------------------------------------------------------------------ */

export interface GpsSimulator {
  readonly intervalMs: number;
  /** The simulated fleet (built from the current mock database on first use). */
  vehicles: () => SimVehicle[];
  /** Whether this equipment id is driven by the simulator. */
  has: (equipmentId: string) => boolean;
  /** The fix a tracker sent at or just before `atMs` (null for a silent tracker after it went quiet). */
  fixAt: (equipmentId: string, atMs: number) => LivePosition | null;
  /** Latest fix of every vehicle (the WebSocket's first message). */
  snapshot: (atMs: number) => LivePosition[];
  /** Fixes due in (fromMs, toMs], in time order (the live deltas). */
  fixesBetween: (fromMs: number, toMs: number) => LivePosition[];
  /** GET /equipment/{id}/track: one point per `stepMs` in [fromMs, toMs). Null if not simulated. */
  track: (equipmentId: string, fromMs: number, toMs: number, stepMs: number) => TrackPoint[] | null;
  /** Rebuilds the fleet (after a mock reset). */
  reset: () => void;
}

export function createGpsSimulator(db: () => MockDb, clock: () => Date, options: GpsSimulatorOptions = {}): GpsSimulator {
  const intervalMs = Math.max(500, options.intervalMs ?? DEFAULT_SIM_INTERVAL_MS);
  const total = Math.max(0, Math.floor(options.vehicles ?? RIVERBED_FLEET.length));
  let fleet: SimVehicle[] | null = null;
  let byId = new Map<string, SimVehicle>();

  const vehicles = () => {
    if (!fleet) {
      fleet = buildFleet(db(), total, intervalMs, clock().getTime());
      byId = new Map(fleet.map((v) => [v.equipmentId, v]));
    }
    return fleet;
  };
  const find = (id: string) => {
    vehicles();
    return byId.get(id);
  };

  /** Report time on the vehicle's grid at or before t. */
  const gridAtOrBefore = (v: SimVehicle, t: number) => Math.floor((t - v.reportOffsetMs) / intervalMs) * intervalMs + v.reportOffsetMs;

  function positionOf(v: SimVehicle, tsMs: number, stale: boolean): LivePosition {
    const localS = (((tsMs / 1000 + v.phaseS) % v.routine.periodS) + v.routine.periodS) % v.routine.periodS;
    const k = kinematics(v.routine, localS);
    return {
      type: "position",
      equipment_id: v.equipmentId,
      code: v.code,
      category: v.category,
      lat: round6(k.point.lat),
      lon: round6(k.point.lon),
      heading_deg: Math.round(k.heading * 10) / 10 % 360,
      speed_kmh: stale ? 0 : Math.round(k.speedKmh * 10) / 10,
      state: stale ? "stale" : k.state,
      operator_name: v.operatorName,
      state_since: new Date(tsMs - Math.round(k.inStateS * 1000)).toISOString(),
      ts: new Date(tsMs).toISOString(),
    };
  }

  function fixAt(equipmentId: string, atMs: number): LivePosition | null {
    const v = find(equipmentId);
    if (!v) return null;
    if (v.silentSinceMs !== undefined && atMs >= v.silentSinceMs) {
      // A silent tracker is reported by the server as stale at its last known place.
      return null;
    }
    return positionOf(v, gridAtOrBefore(v, atMs), false);
  }

  return {
    intervalMs,
    vehicles,
    has: (id) => find(id) !== undefined,
    fixAt,
    snapshot: (atMs) =>
      vehicles().map((v) =>
        v.silentSinceMs !== undefined && atMs >= v.silentSinceMs
          ? { ...positionOf(v, v.silentSinceMs, true), state_since: new Date(v.silentSinceMs).toISOString() }
          : positionOf(v, gridAtOrBefore(v, atMs), false),
      ),
    fixesBetween: (fromMs, toMs) => {
      const out: LivePosition[] = [];
      for (const v of vehicles()) {
        for (let t = gridAtOrBefore(v, fromMs) + intervalMs; t <= toMs; t += intervalMs) {
          if (t <= fromMs) continue;
          if (v.silentSinceMs !== undefined && t >= v.silentSinceMs) break;
          out.push(positionOf(v, t, false));
        }
      }
      return out.sort((a, b) => a.ts.localeCompare(b.ts));
    },
    track: (equipmentId, fromMs, toMs, stepMs) => {
      const v = find(equipmentId);
      if (!v) return null;
      const points: TrackPoint[] = [];
      const until = v.silentSinceMs !== undefined ? Math.min(toMs, v.silentSinceMs + 1) : toMs;
      for (let t = Math.ceil(fromMs / stepMs) * stepMs; t < until; t += stepMs) {
        const p = positionOf(v, t, false);
        points.push({ lat: p.lat, lon: p.lon, ts: p.ts });
      }
      return points;
    },
    reset: () => {
      fleet = null;
      byId = new Map();
    },
  };
}
