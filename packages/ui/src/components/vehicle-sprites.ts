/**
 * Vehicle icon markers for the live map and its legend, plus the map palette (redesign D6).
 *
 * Each machine is a round marker: a white face, a ring in its state colour, a line icon of its
 * type, and the state glyph in a small badge. The same data renders as React SVG (legend, lists,
 * panels) and as an SVG string (rasterised into MapLibre images). Markers keep a fixed on-screen size.
 *
 * MapLibre paints on a canvas and cannot read CSS variables, so the map palette is concrete hex.
 * The values match the design tokens in design-system/MASTER.md §2 (see §2.4 there).
 * State is never colour alone: every state also has a glyph and a word.
 */
import type { GeofenceKind, VehicleState } from "@mine360/schemas";

/* ------------------------------------------------------------------------------------------ */
/* Kinds                                                                                      */
/* ------------------------------------------------------------------------------------------ */

export const VEHICLE_KINDS = ["excavator", "loader", "tipper", "light_vehicle"] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

export const VEHICLE_KIND_LABELS: Record<VehicleKind, string> = {
  excavator: "Excavator",
  loader: "Loader",
  tipper: "Tipper",
  light_vehicle: "Light vehicle",
};

const KIND_ALIASES: Record<string, VehicleKind> = {
  excavator: "excavator",
  digger: "excavator",
  loader: "loader",
  front_loader: "loader",
  wheel_loader: "loader",
  tipper: "tipper",
  truck: "tipper",
  dump_truck: "tipper",
  hauler: "tipper",
  light_vehicle: "light_vehicle",
  lv: "light_vehicle",
  pickup: "light_vehicle",
  bakkie: "light_vehicle",
};

/** Maps an equipment category from the API to a sprite. Unknown categories use the light vehicle. */
export function vehicleKind(category: string): VehicleKind {
  const key = category.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return KIND_ALIASES[key] ?? "light_vehicle";
}

/* ------------------------------------------------------------------------------------------ */
/* Map palette (hex mirrors of the design tokens)                                             */
/* ------------------------------------------------------------------------------------------ */

export interface VehicleStateStyle {
  label: string;
  /** Hex colour of the sprite body and badge (white glyph on it, ≥ 4.5:1). */
  colour: string;
  /** Glyph shapes on a 24 × 24 grid, stroked. */
  glyph: string[];
  /** One-line meaning, shown in the legend. */
  description: string;
}

export const VEHICLE_STATE_STYLES: Record<VehicleState, VehicleStateStyle> = {
  working: {
    label: "Working",
    colour: "#15803D", // --success
    glyph: ["M5 19 14.5 9.5", "M8 6.5c3.5-2.5 8-2 11 1.5"],
    description: "Engine on and doing productive work",
  },
  travelling: {
    label: "Travelling",
    colour: "#1D4ED8", // --info
    glyph: ["M5 12h13", "M13 6.5 18.5 12 13 17.5"],
    description: "Moving between places",
  },
  idle: {
    label: "Idle",
    colour: "#B45309", // --warning
    glyph: ["M12 5.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13", "M12 8.5V12l2.5 1.5"],
    description: "Engine on, not moving or working",
  },
  paused: {
    label: "Paused",
    colour: "#7E22CE", // --estimate-forecast
    glyph: ["M9 6.5v11", "M15 6.5v11"],
    description: "A pause was recorded (reason on the deployment)",
  },
  off: {
    label: "Off",
    colour: "#475569", // --source-system
    glyph: ["M12 5v7", "M7.8 8a6 6 0 1 0 8.4 0"],
    description: "Engine off",
  },
  stale: {
    label: "No signal",
    colour: "#64748B", // --input
    glyph: ["M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6", "M12 17.5h.01"],
    description: "Tracker silent for 2 or more report intervals: last known position",
  },
};

export const GEOFENCE_KIND_STYLES: Record<GeofenceKind, { label: string; colour: string; dashed: boolean }> = {
  base_camp: { label: "Base camp", colour: "#475569", dashed: false }, // --source-system
  work_area: { label: "Work area", colour: "#15803D", dashed: false }, // --success
  wash_plant: { label: "Wash plant", colour: "#1D4ED8", dashed: false }, // --info
  fuel_bay: { label: "Fuel bay", colour: "#B45309", dashed: false }, // --warning
  stockpile: { label: "Stockpile", colour: "#92400E", dashed: false }, // --source-manual
  no_go: { label: "No-go zone", colour: "#B91C1C", dashed: true }, // --destructive
};

/** Selection ring and trail colour on the map (--ring / --accent-blue, light theme). */
export const MAP_HIGHLIGHT_COLOUR = "#155DFC";

/* ------------------------------------------------------------------------------------------ */
/* Icon markers                                                                               */
/* ------------------------------------------------------------------------------------------ */

/** Line icons per machine type, on a 24 × 24 grid, stroked like lucide (lucide has no excavator). */
export const VEHICLE_ICON_GLYPHS: Record<VehicleKind, string[]> = {
  excavator: [
    "M5 15h9a2 2 0 0 1 0 4H5a2 2 0 0 1 0-4z",
    "M5 15v-4h6v4",
    "M6.5 11V8h3l1.5 3",
    "M11 12l4-6 5 3",
    "M20 9l1 5h-3.5",
  ],
  loader: [
    "M8.5 17.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
    "M17.5 17.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
    "M3.5 16v-5h4.5l2 4h4.5",
    "M5 11V7h3v4",
    "M14.5 15l3-6",
    "M16.5 8h4.5l-1 5h-2",
  ],
  tipper: [
    "M8 17.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
    "M19 17.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
    "M2.5 6.5h10.5l-1.5 7H2.5z",
    "M13.5 9h3.5l4 4v3h-7.5",
    "M2.5 15.5h1.5M8 15.5h7",
  ],
  light_vehicle: [
    "M8 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
    "M19 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
    "M4 17H2.5v-3.5l3-1.5 2-4h6.5l3 4h4v5H19",
    "M8 17h7",
    "M8.5 12h6",
  ],
};

/** Ink of the machine icon on the white marker face. */
export const MARKER_INK = "#18181B";

/** On-screen size of a map marker (CSS px, the map's own units). */
export const MARKER_SIZE_PX = 40;

/** Marker artwork on a 48 × 48 grid: face, state ring, machine icon, state badge. */
function markerParts(kind: VehicleKind, state: VehicleState): string {
  const { colour, glyph } = VEHICLE_STATE_STYLES[state];
  const icon = VEHICLE_ICON_GLYPHS[kind].map((d) => `<path d="${d}"/>`).join("");
  const badge = glyph.map((d) => `<path d="${d}"/>`).join("");
  return (
    `<circle cx="24" cy="24" r="19" fill="#FFFFFF" stroke="${colour}" stroke-width="4"/>` +
    `<g transform="translate(11 11) scale(1.08)" fill="none" stroke="${MARKER_INK}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${icon}</g>` +
    `<circle cx="38" cy="38" r="9" fill="${colour}" stroke="#FFFFFF" stroke-width="2"/>` +
    `<g transform="translate(32 32) scale(0.5)" fill="none" stroke="#FFFFFF" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round">${badge}</g>`
  );
}

/** SVG markup of a marker, `size` px square (rasterise at size × pixel ratio for sharpness). */
export function vehicleMarkerSvg(kind: VehicleKind, state: VehicleState, size = MARKER_SIZE_PX): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 48 48">${markerParts(kind, state)}</svg>`;
}

/** The heading arrow: a small pointer on the top of the ring, rotated by the map to the heading. */
export function vehicleHeadingSvg(size = MARKER_SIZE_PX): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 48 48">` +
    `<path d="M24 0.5 30 8.5H18z" fill="${MARKER_INK}" stroke="#FFFFFF" stroke-width="1.5" stroke-linejoin="round"/></svg>`
  );
}

/** Inner markup (for React rendering of the same marker). */
export function vehicleMarkerMarkup(kind: VehicleKind, state: VehicleState): string {
  return markerParts(kind, state);
}

/** SVG markup of the round state badge (white glyph on the state colour), `size` px square. */
export function vehicleStateBadgeSvg(state: VehicleState, size = 24): string {
  const { colour, glyph } = VEHICLE_STATE_STYLES[state];
  const paths = glyph.map((d) => `<path d="${d}"/>`).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">` +
    `<circle cx="12" cy="12" r="11" fill="${colour}" stroke="#FFFFFF" stroke-width="1.5"/>` +
    `<g fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`
  );
}
