import { useGeofences, type PositionsSocket } from "@mine360/api-client";
import { Skeleton } from "@mine360/ui";
import { useCallback } from "react";
import { SHOW_ALL } from "../layers/features";
import { useLivePositions } from "../live/use-live-positions";
import { useSampledVehicles } from "../live/use-sampled-vehicles";
import { ConnectionStatus } from "./connection-status";
import { LiveMap } from "./live-map";

export interface MiniLiveMapProps {
  siteId: string | null;
  /** Clicking a machine opens it on the full Live Map, e.g. (id) => navigate(`/map?vehicle=${id}`). */
  onOpenVehicle: (equipmentId: string) => void;
  /** Test seams. */
  connect?: (siteId: string) => PositionsSocket;
  webgl?: boolean;
}

/** A small live map for the Overview: the same feed and sprites as Live Map, without the panels. */
export function MiniLiveMap({
  siteId,
  onOpenVehicle,
  connect,
  webgl,
}: MiniLiveMapProps) {
  const { store, connection, retryAtMs } = useLivePositions(siteId, {
    connect,
  });
  const geofences = useGeofences({ limit: 200 });
  const { vehicles } = useSampledVehicles(store, 2000);
  const onSelect = useCallback(
    (id: string | null) => {
      if (id) onOpenVehicle(id);
    },
    [onOpenVehicle],
  );
  const stale = vehicles.filter((v) => v.stale).length;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          <span className="font-semibold tabular-nums">{vehicles.length}</span>{" "}
          machines reporting
          {stale > 0 ? (
            <span className="text-muted-foreground">
              {" "}
              · {stale} with no signal
            </span>
          ) : null}
        </span>
        <ConnectionStatus connection={connection} retryAtMs={retryAtMs} />
      </div>
      <div className="relative h-72 overflow-hidden rounded-xl bg-muted ring-1 ring-border">
        {geofences.isPending ? (
          <Skeleton
            className="size-full rounded-none"
            aria-label="Loading the map"
          />
        ) : (
          <LiveMap
            store={store}
            geofences={geofences.data?.items ?? []}
            filter={SHOW_ALL}
            allowedIds={null}
            selectedId={null}
            onSelect={onSelect}
            selectedTrack={undefined}
            label="Live map of the site (select a machine to open it on Live Map)"
            webgl={webgl}
          />
        )}
      </div>
    </div>
  );
}
