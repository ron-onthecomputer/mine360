/**
 * The MapLibre part of the live map. Loaded lazily (see live-map.tsx) so MapLibre never enters
 * the bundle of other routes. Vehicle data does not pass through React: a frame loop samples the
 * positions store and pushes GeoJSON to the map source at ≤ 10 fps.
 */
import "maplibre-gl/dist/maplibre-gl.css";
import type { Geofence, TrackPoint } from "@mine360/schemas";
import { setWorkerUrl, type GeoJSONSource, type LngLatBoundsLike } from "maplibre-gl";
// MapLibre finds its worker relative to its own file, which breaks once Vite bundles or
// pre-bundles it. Vite builds the worker as its own asset and we give MapLibre that URL.
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AttributionControl,
  Layer,
  Map as ReactMap,
  NavigationControl,
  ScaleControl,
  Source,
  type MapLayerMouseEvent,
  type MapRef,
} from "react-map-gl/maplibre";
import { EMPTY_COLLECTION, geofenceFeatures, isVisible, trailFeature, vehicleFeatures, type VehicleFilter, boundsOf } from "../layers/features";
import { baseMapStyle, geofenceLayers, MAX_ZOOM, SOURCES, VEHICLE_LAYER_IDS, vehicleLayers } from "../layers/map-style";
import { registerSpriteImages } from "../layers/sprite-images";
import { startFrameLoop } from "../live/frame-loop";
import type { LivePositionsStore } from "../live/positions-store";

export interface LiveMapCanvasProps {
  store: LivePositionsStore;
  geofences: readonly Geofence[];
  filter: VehicleFilter;
  /** Machines this view may show (null = whole site). */
  allowedIds: ReadonlySet<string> | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Server track of the selected vehicle (last 15 minutes). */
  selectedTrack: readonly TrackPoint[] | undefined;
  /** Accessible name of the map region. */
  label: string;
  /** Overrides VITE_TILES_URL (tests, demos). */
  tilesUrl?: string;
}

setWorkerUrl(maplibreWorkerUrl);

/** Without a geofence or a vehicle to frame, the map starts on the site's latitude band at zoom 2. */
const WORLD_VIEW = { longitude: 31, latitude: -17, zoom: 2 };

export function LiveMapCanvas({ store, geofences, filter, allowedIds, selectedId, onSelect, selectedTrack, label, tilesUrl }: LiveMapCanvasProps) {
  const mapRef = useRef<MapRef>(null);
  const [ready, setReady] = useState(false);
  const [hovering, setHovering] = useState(false);

  // Inputs read by the frame loop; `inputs.version` tells it to redraw after a prop change.
  const inputs = useRef({ filter, allowedIds, selectedId, selectedTrack, version: 0 });
  useEffect(() => {
    const current = inputs.current;
    inputs.current = { filter, allowedIds, selectedId, selectedTrack, version: current.version + 1 };
  }, [filter, allowedIds, selectedId, selectedTrack]);

  const bounds = useMemo(() => boundsOf(geofences), [geofences]);
  const mapStyle = useMemo(() => baseMapStyle(tilesUrl), [tilesUrl]);
  const geofenceData = useMemo(() => geofenceFeatures(geofences), [geofences]);
  const layers = useMemo(() => vehicleLayers(), []);
  const [initialView] = useState(() =>
    bounds ? { bounds: bounds as LngLatBoundsLike, fitBoundsOptions: { padding: 48, maxZoom: 16 } } : WORLD_VIEW,
  );

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current?.getMap();
    if (!map) return;
    let drawnVersion = -1;
    let drawnInputs = -1;
    let framed = bounds !== null;

    const stop = startFrameLoop(
      (now) => {
        const { filter: f, allowedIds: allowed, selectedId: selected, selectedTrack: track } = inputs.current;
        drawnVersion = store.version;
        drawnInputs = inputs.current.version;
        const samples = store.sample(now).filter((v) => isVisible(v, f, allowed));
        (map.getSource(SOURCES.vehicles) as GeoJSONSource | undefined)?.setData(vehicleFeatures(samples, { nowMs: now, selectedId: selected }));
        const head = selected ? (samples.find((v) => v.id === selected) ?? null) : null;
        (map.getSource(SOURCES.trail) as GeoJSONSource | undefined)?.setData(
          head ? trailFeature(track, store.history(head.id), head) : EMPTY_COLLECTION,
        );
        if (!framed && samples.length > 0) {
          // No geofences: frame the first vehicles instead.
          const b = boundsOf([], samples);
          if (b) map.fitBounds(b, { padding: 64, maxZoom: 16, duration: 0 });
          framed = true;
        }
      },
      {
        maxFps: 10,
        // Redraw while something glides, after any change, and every 5 s for "last seen" labels.
        shouldRender: (now, since) =>
          store.isAnimating(now) || store.version !== drawnVersion || inputs.current.version !== drawnInputs || since > 5000,
      },
    );
    return stop;
  }, [ready, store, bounds]);

  const onLoad = () => {
    const map = mapRef.current?.getMap();
    if (!map) return;
    registerSpriteImages(map)
      .catch((error: unknown) => console.error("[map] Vehicle sprites failed to load", error))
      .finally(() => setReady(true));
  };

  const onClick = (event: MapLayerMouseEvent) => {
    const id = event.features?.[0]?.properties?.id;
    onSelect(typeof id === "string" ? id : null);
  };

  return (
    <div role="region" aria-label={label} className="size-full">
      <ReactMap
        ref={mapRef}
        initialViewState={initialView}
        mapStyle={mapStyle}
        maxZoom={MAX_ZOOM}
        interactiveLayerIds={[...VEHICLE_LAYER_IDS]}
        onClick={onClick}
        onMouseEnter={() => setHovering(true)}
        onMouseLeave={() => setHovering(false)}
        cursor={hovering ? "pointer" : "grab"}
        onLoad={onLoad}
        attributionControl={false}
        style={{ width: "100%", height: "100%" }}
      >
        <NavigationControl position="top-right" visualizePitch />
        <ScaleControl position="bottom-left" unit="metric" />
        <AttributionControl position="bottom-right" compact />
        <Source id={SOURCES.geofences} type="geojson" data={geofenceData}>
          {geofenceLayers().map((layer) => (
            <Layer key={layer.id} {...layer} />
          ))}
        </Source>
        <Source id={SOURCES.trail} type="geojson" data={EMPTY_COLLECTION}>
          {layers
            .filter((l) => "source" in l && l.source === SOURCES.trail)
            .map((layer) => (
              <Layer key={layer.id} {...layer} />
            ))}
        </Source>
        <Source id={SOURCES.vehicles} type="geojson" data={EMPTY_COLLECTION}>
          {layers
            .filter((l) => "source" in l && l.source === SOURCES.vehicles)
            .map((layer) => (
              <Layer key={layer.id} {...layer} />
            ))}
        </Source>
      </ReactMap>
    </div>
  );
}
