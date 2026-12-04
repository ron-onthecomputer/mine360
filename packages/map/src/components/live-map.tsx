import { Skeleton } from "@mine360/ui";
import { MapIcon } from "lucide-react";
import { Component, lazy, memo, Suspense, type ReactNode } from "react";
import { canRenderMap } from "../live/webgl";
import type { LiveMapCanvasProps } from "./live-map-canvas";

// MapLibre (≈ 250 KB gzipped) loads only when a map is actually shown.
const LazyCanvas = lazy(() => import("./live-map-canvas").then((m) => ({ default: m.LiveMapCanvas })));

function MapUnavailable({ reason }: { reason: string }) {
  return (
    <div role="status" className="flex size-full flex-col items-center justify-center gap-2 bg-muted p-6 text-center text-muted-foreground">
      <MapIcon aria-hidden="true" className="size-6" />
      <p className="font-semibold text-foreground">The map cannot be drawn on this device</p>
      <p className="max-w-sm text-sm">{reason} The machine list beside it still updates live.</p>
    </div>
  );
}

class MapErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    console.error("[map] The map failed to start", error);
  }

  override render() {
    return this.state.failed ? <MapUnavailable reason="The map failed to start." /> : this.props.children;
  }
}

export interface LiveMapProps extends LiveMapCanvasProps {
  /** Skip the WebGL check (tests). */
  webgl?: boolean;
}

/**
 * The live map: lazy MapLibre canvas with a loading skeleton and a no-WebGL fallback. Memoised:
 * the page re-renders every second for its list, the map only when its own inputs change.
 */
export const LiveMap = memo(function LiveMap({ webgl, ...props }: LiveMapProps) {
  const supported = webgl ?? canRenderMap();
  if (!supported) return <MapUnavailable reason="It needs WebGL, which this browser has turned off." />;
  return (
    <MapErrorBoundary>
      <Suspense fallback={<Skeleton className="size-full rounded-none" aria-label="Loading the map" />}>
        <LazyCanvas {...props} />
      </Suspense>
    </MapErrorBoundary>
  );
});
