// @mine360/map — live map: positions stream, interpolation, MapLibre layers and the Live Map page.
// MapLibre itself is only in the lazily loaded canvas chunk (components/live-map-canvas.tsx).
export { LiveMapScreen, type LiveMapScreenProps } from "./live-map-screen";
export { LiveMap, type LiveMapProps } from "./components/live-map";
export { MiniLiveMap, type MiniLiveMapProps } from "./components/mini-live-map";
export { canRenderMap } from "./live/webgl";
export { MapLegend } from "./components/map-legend";
export { MapFilters, type MapFiltersProps } from "./components/map-filters";
export { VehicleList, type VehicleListProps } from "./components/vehicle-list";
export { VehiclePanel, type VehiclePanelProps } from "./components/vehicle-panel";
export { ConnectionStatus, type ConnectionStatusProps } from "./components/connection-status";
export {
  LivePositionsStore,
  DEFAULT_INTERVAL_MS,
  HISTORY_MS,
  STALE_AFTER_INTERVALS,
  lerpHeading,
  type HistoryPoint,
  type VehicleSample,
} from "./live/positions-store";
export { useLivePositions, type LiveConnection, type UseLivePositionsOptions, type UseLivePositionsResult } from "./live/use-live-positions";
export { useSampledVehicles } from "./live/use-sampled-vehicles";
export { useFleetContext, ACTIVE_DEPLOYMENT_STATUSES, type FleetContext } from "./live/use-fleet-context";
export { startFrameLoop, type FrameLoopOptions } from "./live/frame-loop";
export { backoffDelay, type BackoffOptions } from "./live/backoff";
export {
  SHOW_ALL,
  isVisible,
  vehicleFeatures,
  trailFeature,
  geofenceFeatures,
  boundsOf,
  vehicleLabel,
  lastSeenText,
  spriteImageId,
  type VehicleFilter,
  type VehicleFeatureProps,
} from "./layers/features";
export { baseMapStyle, MARKER_PX, OSM_RASTER_TILES } from "./layers/map-style";
