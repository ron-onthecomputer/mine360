import type { Geofence } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import type { VehicleSample } from "../live/positions-store";
import { boundsOf, geofenceFeatures, isVisible, SHOW_ALL, trailFeature, vehicleFeatures } from "./features";
import { baseMapStyle, HEADING_IMAGE_ID, MARKER_PIXEL_RATIO, MARKER_PX, OSM_RASTER_TILES, VEHICLE_LAYER_IDS, vehicleLayers } from "./map-style";
import { spriteDefinitions } from "./sprite-images";

const NOW = Date.parse("2026-11-26T10:00:00.000Z");
const LAT = -17.1;

function sample(overrides: Partial<VehicleSample> = {}): VehicleSample {
  return {
    id: "eq_tt01",
    code: "TT 01",
    category: "tipper",
    kind: "tipper",
    lat: LAT,
    lon: 31.05,
    heading: 123.456,
    speedKmh: 22,
    state: "travelling",
    reportedState: "travelling",
    stale: false,
    operatorName: "Kudakwashe Marufu",
    stateSinceMs: NOW - 60_000,
    lastSeenMs: NOW - 2000,
    moving: true,
    ...overrides,
  };
}

describe("vehicle markers (redesign D6)", () => {
  it("draws machines as fixed-size icon markers, with the heading arrow only for moving machines", () => {
    const layers = vehicleLayers();
    const marker = layers.find((l) => l.id === VEHICLE_LAYER_IDS[0]);
    const heading = layers.find((l) => l.id === "m360-vehicle-heading");
    expect(marker?.type === "symbol" && marker.layout?.["icon-size"]).toBe(1);
    expect(heading?.type === "symbol" && heading.filter).toEqual(["get", "moving"]);
    expect(heading?.type === "symbol" && heading.layout?.["icon-image"]).toBe(HEADING_IMAGE_ID);
  });

  it("rasterises markers sharply at the marker size", () => {
    const def = spriteDefinitions()[0];
    expect(def?.pixelRatio).toBe(MARKER_PIXEL_RATIO);
    expect(def?.svg).toContain(`width="${MARKER_PX * MARKER_PIXEL_RATIO}"`);
  });
});

describe("base map", () => {
  it("falls back to OpenStreetMap raster tiles with attribution and glyphs", () => {
    const style = baseMapStyle("");
    expect(typeof style).toBe("object");
    if (typeof style === "string") return;
    const source = style.sources.base as { tiles: string[]; attribution: string };
    expect(source.tiles).toEqual([OSM_RASTER_TILES]);
    expect(source.attribution).toContain("OpenStreetMap");
    expect(style.glyphs).toContain("{fontstack}");
  });

  it("uses VITE_TILES_URL as a raster template or as a full style URL", () => {
    const raster = baseMapStyle("https://tiles.example/{z}/{x}/{y}.png");
    expect(typeof raster === "object" && (raster.sources.base as { tiles: string[] }).tiles).toEqual(["https://tiles.example/{z}/{x}/{y}.png"]);
    expect(baseMapStyle("https://tiles.example/style.json")).toBe("https://tiles.example/style.json");
  });
});

describe("vehicle features", () => {
  it("picks the marker by kind and state, shows the heading while moving, and fades stale vehicles with 'last seen'", () => {
    const fc = vehicleFeatures(
      [sample(), sample({ id: "eq_tt03", code: "TT 03", state: "stale", stale: true, lastSeenMs: NOW - 40 * 60_000 })],
      { nowMs: NOW, selectedId: "eq_tt01" },
    );
    const [live, stale] = fc.features.map((f) => f.properties);
    expect(live).toMatchObject({ sprite: "m360-vehicle-tipper-travelling", heading: 123.5, moving: true, opacity: 1, label: "TT 01", selected: true });
    expect(stale).toMatchObject({ sprite: "m360-vehicle-tipper-stale", moving: false, opacity: 0.45, label: "TT 03 · last seen 40 min ago", selected: false });
    expect(fc.features[0]?.geometry.coordinates).toEqual([31.05, LAT]);
  });

  it("filters by type, state and the allowed machines", () => {
    const v = sample();
    expect(isVisible(v, SHOW_ALL, null)).toBe(true);
    expect(isVisible(v, { ...SHOW_ALL, kinds: new Set(["excavator"]) }, null)).toBe(false);
    expect(isVisible(v, { ...SHOW_ALL, states: new Set(["working"]) }, null)).toBe(false);
    expect(isVisible(v, SHOW_ALL, new Set(["eq_other"]))).toBe(false);
  });

  it("has a marker image for every kind × state, and the heading arrow", () => {
    const ids = spriteDefinitions().map((d) => d.id);
    expect(ids).toHaveLength(4 * 6 + 1);
    expect(ids).toContain("m360-vehicle-light_vehicle-paused");
    expect(ids).toContain(HEADING_IMAGE_ID);
  });
});

describe("trail", () => {
  it("merges the server track with live fixes, keeps 15 minutes, and ends at the drawn position", () => {
    const iso = (min: number) => new Date(NOW + min * 60_000).toISOString();
    const server = [-20, -14, -10, -5].map((m, i) => ({ lat: LAT, lon: 31 + i / 1000, ts: iso(m) }));
    const live = [
      { lat: LAT, lon: 31.004, tsMs: NOW - 5 * 60_000 }, // same time as a server point: one point only
      { lat: LAT, lon: 31.005, tsMs: NOW },
    ];
    const fc = trailFeature(server, live, { lat: LAT, lon: 31.0051 });
    const coords = fc.features[0]?.geometry.coordinates.map((c) => c[0]);
    expect(coords).toEqual([31.001, 31.002, 31.004, 31.005, 31.0051]);
  });

  it("is empty with fewer than two points", () => {
    expect(trailFeature([], [], { lat: LAT, lon: 31 }).features).toHaveLength(0);
  });
});

describe("geofences", () => {
  const fences: Geofence[] = [
    { id: "a", name: "Base camp", kind: "base_camp", geojson: { type: "Polygon", coordinates: [[[31, -17.2], [31.1, -17.2], [31.1, -17.1], [31, -17.2]]] } },
    { id: "b", name: "River", kind: "no_go", geojson: { type: "Polygon", coordinates: [[[31.2, -17.3], [31.3, -17.3], [31.3, -17.25], [31.2, -17.3]]] } },
  ];

  it("colours by kind and marks no-go zones dashed", () => {
    const props = geofenceFeatures(fences).features.map((f) => f.properties);
    expect(props[0]).toMatchObject({ name: "Base camp", kind: "base_camp", dashed: false });
    expect(props[1]).toMatchObject({ kind: "no_go", dashed: true, colour: "#B91C1C" });
  });

  it("computes the bounds that frame the site", () => {
    expect(boundsOf(fences)).toEqual([
      [31, -17.3],
      [31.3, -17.1],
    ]);
    expect(boundsOf([])).toBeNull();
  });
});
