/**
 * Base map and layer definitions. Pure data, so it can be tested without WebGL.
 *
 * VITE_TILES_URL may be a MapLibre style URL (…/style.json) or a raster tile template
 * (…/{z}/{x}/{y}.png). Without it the map uses OpenStreetMap raster tiles.
 */
import { MAP_HIGHLIGHT_COLOUR, MARKER_SIZE_PX } from "@mine360/ui";
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";

export const OSM_RASTER_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
/** Glyphs for geofence and vehicle labels when the base map is raster (no style of its own). */
export const FALLBACK_GLYPHS = "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf";
export const LABEL_FONT = ["Open Sans Semibold"];

export function baseMapStyle(tilesUrl: string | undefined = import.meta.env.VITE_TILES_URL): string | StyleSpecification {
  const url = tilesUrl?.trim();
  if (url && !url.includes("{z}")) return url; // a full MapLibre style
  return {
    version: 8,
    glyphs: FALLBACK_GLYPHS,
    sources: {
      base: {
        type: "raster",
        tiles: [url || OSM_RASTER_TILES],
        tileSize: 256,
        maxzoom: 19,
        attribution: url ? "" : OSM_ATTRIBUTION,
      },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#E8E6DF" } },
      { id: "base", type: "raster", source: "base" },
    ],
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Vehicle markers                                                                            */
/* ------------------------------------------------------------------------------------------ */

/** Marker images are rasterised at this many image pixels per CSS pixel, for sharp edges. */
export const MARKER_PIXEL_RATIO = 2;
/** Markers keep a fixed on-screen size at every zoom (redesign D6: icons, not to-scale sprites). */
export const MARKER_PX = MARKER_SIZE_PX;
export const MAX_ZOOM = 21;

/* ------------------------------------------------------------------------------------------ */
/* Layers                                                                                     */
/* ------------------------------------------------------------------------------------------ */

export const SOURCES = { geofences: "m360-geofences", vehicles: "m360-vehicles", trail: "m360-trail" } as const;
export const VEHICLE_LAYER_IDS = ["m360-vehicle-markers", "m360-vehicle-labels"] as const;
export const HEADING_IMAGE_ID = "m360-vehicle-heading";

export function geofenceLayers(): LayerSpecification[] {
  const noGo = ["==", ["get", "kind"], "no_go"] as ExpressionSpecification;
  return [
    {
      id: "m360-geofence-fill",
      type: "fill",
      source: SOURCES.geofences,
      paint: { "fill-color": ["get", "colour"], "fill-opacity": ["case", noGo, 0.22, 0.1] },
    },
    {
      id: "m360-geofence-line",
      type: "line",
      source: SOURCES.geofences,
      filter: ["!", ["get", "dashed"]],
      paint: { "line-color": ["get", "colour"], "line-width": 2 },
    },
    {
      id: "m360-geofence-line-dashed",
      type: "line",
      source: SOURCES.geofences,
      filter: ["get", "dashed"],
      paint: { "line-color": ["get", "colour"], "line-width": 2.5, "line-dasharray": [2, 1.5] },
    },
    {
      id: "m360-geofence-label",
      type: "symbol",
      source: SOURCES.geofences,
      layout: { "text-field": ["get", "name"], "text-font": LABEL_FONT, "text-size": 13, "text-max-width": 10 },
      paint: { "text-color": ["get", "colour"], "text-halo-color": "#FFFFFF", "text-halo-width": 2 },
    },
  ];
}

/** Trail, selection ring, markers, heading arrows (moving machines only) and code labels. */
export function vehicleLayers(): LayerSpecification[] {
  const common = { "icon-allow-overlap": true, "icon-ignore-placement": true, "symbol-sort-key": ["get", "sortKey"] as ExpressionSpecification };
  return [
    {
      id: "m360-trail",
      type: "line",
      source: SOURCES.trail,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": MAP_HIGHLIGHT_COLOUR, "line-width": 4, "line-opacity": 0.85 },
    },
    {
      id: "m360-vehicle-selected",
      type: "circle",
      source: SOURCES.vehicles,
      filter: ["get", "selected"],
      paint: {
        "circle-radius": MARKER_PX / 2 + 8,
        "circle-color": MAP_HIGHLIGHT_COLOUR,
        "circle-opacity": 0.15,
        "circle-stroke-color": MAP_HIGHLIGHT_COLOUR,
        "circle-stroke-width": 3,
      },
    },
    {
      id: VEHICLE_LAYER_IDS[0],
      type: "symbol",
      source: SOURCES.vehicles,
      layout: { ...common, "icon-image": ["get", "sprite"], "icon-size": 1 },
      paint: { "icon-opacity": ["get", "opacity"] },
    },
    {
      // A pointer on the ring, turned to the heading: only while the machine moves.
      id: "m360-vehicle-heading",
      type: "symbol",
      source: SOURCES.vehicles,
      filter: ["get", "moving"],
      layout: {
        ...common,
        "icon-image": HEADING_IMAGE_ID,
        "icon-size": 1,
        "icon-rotate": ["get", "heading"],
        "icon-rotation-alignment": "map",
      },
      paint: { "icon-opacity": ["get", "opacity"] },
    },
    {
      id: VEHICLE_LAYER_IDS[1],
      type: "symbol",
      source: SOURCES.vehicles,
      layout: {
        "text-field": ["get", "label"],
        "text-font": LABEL_FONT,
        "text-size": 12,
        "text-anchor": "top",
        "text-offset": [0, MARKER_PX / 2 / 12 + 0.3],
        "text-allow-overlap": true,
        "text-ignore-placement": true,
        "symbol-sort-key": ["get", "sortKey"],
      },
      paint: {
        "text-color": "#18181B",
        "text-halo-color": "#FFFFFF",
        "text-halo-width": 2,
        "text-opacity": ["case", ["get", "selected"], 1, ["max", ["get", "opacity"], 0.75]],
      },
    },
  ];
}
