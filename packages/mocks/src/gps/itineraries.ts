/**
 * Looping daily routines for the simulated fleet: haul roads between base camp, the pits, the
 * ROM stockpile and the wash plant (seed PLACES), with realistic speeds and state changes.
 * Everything here is a pure description; simulator.ts turns it into positions.
 */
import type { VehicleState } from "@mine360/schemas";
import { PLACES } from "../seed";
import { offset, type Point } from "./geo";

/** Excavator slewing between dig face and truck, or a loader shuttling at the face. */
export type Motion =
  | { type: "dig"; swingDeg: number; cycleS: number }
  | { type: "shuttle"; lengthM: number; cycleS: number };

export type Leg =
  | { kind: "drive"; path: Point[]; speedKmh: number }
  | { kind: "stay"; at: Point; seconds: number; state: Exclude<VehicleState, "travelling" | "stale">; motion?: Motion };

const P = PLACES;
const pt = (lat: number, lon: number): Point => ({ lat, lon });

/** Haul roads as waypoint lists. The camp–south road keeps west of the riverbank no-go buffer. */
export const ROADS = {
  campToNorthPit: [P.fuelBay, pt(-17.0985, 31.056), pt(-17.094, 31.064), pt(-17.088, 31.073), P.northPit],
  northPitToWashPlant: [P.northPit, pt(-17.086, 31.0855), pt(-17.093, 31.0872), P.washPlant],
  stockpileToWashPlant: [P.stockpile, pt(-17.0982, 31.0862), P.washPlant],
  campToStockpile: [P.fuelBay, pt(-17.1003, 31.058), pt(-17.0992, 31.07), pt(-17.0978, 31.079), P.stockpile],
  campToSouthPit: [P.fuelBay, pt(-17.104, 31.052), pt(-17.112, 31.056), pt(-17.12, 31.06), P.southPit],
} satisfies Record<string, Point[]>;

export const reverse = (path: Point[]) => [...path].reverse();

/** Shifts a whole routine sideways so generated vehicles do not sit exactly on top of each other. */
export function shiftLegs(legs: Leg[], dxM: number, dyM: number): Leg[] {
  const move = (p: Point) => offset(p, dxM, dyM);
  return legs.map((leg) => (leg.kind === "drive" ? { ...leg, path: leg.path.map(move) } : { ...leg, at: move(leg.at) }));
}

const R = ROADS;
const dig: Motion = { type: "dig", swingDeg: 70, cycleS: 60 }; // normal cycle 60 s (EX 01 profile)
const shuttle: Motion = { type: "shuttle", lengthM: 18, cycleS: 45 };

/** EX 01: warm-up at the fuel bay, track to North pit at 5 km/h, dig with a hose-check pause, return. */
export const excavatorRoutine = (): Leg[] => [
  { kind: "stay", at: P.fuelBay, seconds: 600, state: "off" },
  { kind: "stay", at: P.fuelBay, seconds: 180, state: "idle" },
  { kind: "drive", path: R.campToNorthPit, speedKmh: 5 },
  { kind: "stay", at: P.northPit, seconds: 2700, state: "working", motion: dig },
  { kind: "stay", at: P.northPit, seconds: 600, state: "paused" },
  { kind: "stay", at: P.northPit, seconds: 2400, state: "working", motion: dig },
  { kind: "drive", path: reverse(R.campToNorthPit), speedKmh: 5 },
  { kind: "stay", at: P.fuelBay, seconds: 300, state: "idle" },
];

/** FL 01: loads at the stockpile, carries to the wash plant hopper at 10 km/h, feeds, returns. */
export const loaderRoutine = (): Leg[] => [
  { kind: "stay", at: P.stockpile, seconds: 600, state: "working", motion: shuttle },
  { kind: "drive", path: R.stockpileToWashPlant, speedKmh: 10 },
  { kind: "stay", at: P.washPlant, seconds: 300, state: "working", motion: shuttle },
  { kind: "drive", path: reverse(R.stockpileToWashPlant), speedKmh: 12 },
  { kind: "stay", at: P.stockpile, seconds: 120, state: "idle" },
];

/** TT 01: loaded at North pit, hauls to the wash plant at 22 km/h, tips, returns empty at 30 km/h. */
export const pitHaulRoutine = (): Leg[] => [
  { kind: "stay", at: P.northPit, seconds: 150, state: "idle" },
  { kind: "drive", path: R.northPitToWashPlant, speedKmh: 22 },
  { kind: "stay", at: P.washPlant, seconds: 75, state: "working" },
  { kind: "drive", path: reverse(R.northPitToWashPlant), speedKmh: 30 },
];

/** TT 02: short stockpile → wash plant shuttle, with a driver break every second loop. */
export const stockpileShuttleRoutine = (): Leg[] => {
  const loop: Leg[] = [
    { kind: "stay", at: P.stockpile, seconds: 120, state: "idle" },
    { kind: "drive", path: R.stockpileToWashPlant, speedKmh: 18 },
    { kind: "stay", at: P.washPlant, seconds: 75, state: "working" },
    { kind: "drive", path: reverse(R.stockpileToWashPlant), speedKmh: 25 },
  ];
  return [...loop, ...loop, { kind: "stay", at: P.stockpile, seconds: 300, state: "paused" }];
};

/** EX 02 in South pit: digging with short idle gaps while trucks swap. */
export const southPitRoutine = (): Leg[] => [
  { kind: "stay", at: P.southPit, seconds: 3000, state: "working", motion: { ...dig, cycleS: 65 } },
  { kind: "stay", at: P.southPit, seconds: 240, state: "idle" },
];

/** Light vehicle doing a site round: camp → stockpile → wash plant → camp at 30–40 km/h. */
export const lightVehicleRoutine = (): Leg[] => [
  { kind: "drive", path: R.campToStockpile, speedKmh: 40 },
  { kind: "stay", at: P.stockpile, seconds: 240, state: "idle" },
  { kind: "drive", path: R.stockpileToWashPlant, speedKmh: 30 },
  { kind: "stay", at: P.washPlant, seconds: 400, state: "off" },
  { kind: "drive", path: reverse(R.stockpileToWashPlant), speedKmh: 30 },
  { kind: "drive", path: reverse(R.campToStockpile), speedKmh: 40 },
  { kind: "stay", at: P.fuelBay, seconds: 300, state: "off" },
];

/** Where TT 03 was when its tracker went silent (it stays "stale"). */
export const SILENT_TRACKER_AT = offset(P.southPit, 120, 60);
