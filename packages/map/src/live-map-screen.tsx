import { useEquipmentTrack, useGeofences, type PositionsSocket } from "@mine360/api-client";
import { Alert, AlertDescription, AlertTitle, Badge, cn, EmptyState, PageHeader, SectionCard, Skeleton } from "@mine360/ui";
import { keepPreviousData } from "@tanstack/react-query";
import { SatelliteDishIcon, SparklesIcon, TruckIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { ConnectionStatus } from "./components/connection-status";
import { LiveMap } from "./components/live-map";
import { MapFilters } from "./components/map-filters";
import { MapLegend } from "./components/map-legend";
import { VehicleList } from "./components/vehicle-list";
import { VehiclePanel } from "./components/vehicle-panel";
import { isVisible, lastSeenText, SHOW_ALL, type VehicleFilter } from "./layers/features";
import { HISTORY_MS } from "./live/positions-store";
import { useFleetContext } from "./live/use-fleet-context";
import { useLivePositions } from "./live/use-live-positions";
import { useSampledVehicles } from "./live/use-sampled-vehicles";

export interface LiveMapScreenProps {
  /** The signed-in user's site (Me.site_id). */
  siteId: string | null;
  title: string;
  description: string;
  /** Limit the view to machines deployed today in these sections (supervisor). Omit for the whole site. */
  sectionIds?: readonly string[];
  /** Link target for a machine's active deployment. */
  deploymentHref?: (deploymentId: string) => string;
  /** The positions come from the GPS simulator (mock mode): labelled as such (INV-25). */
  simulated?: boolean;
  /** Test seams. */
  connect?: (siteId: string) => PositionsSocket;
  webgl?: boolean;
}

const TRACK_REFRESH_MS = 60_000;

/** The last 15 minutes, refreshed every minute while a machine is selected (and on each new selection). */
function makeTrackWindow() {
  const to = Date.now();
  return { from: new Date(to - HISTORY_MS).toISOString(), to: new Date(to).toISOString() };
}

function useTrackWindow(active: boolean) {
  const [window_, setWindow] = useState(makeTrackWindow);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setWindow(makeTrackWindow()), TRACK_REFRESH_MS);
    return () => clearInterval(timer);
  }, [active]);
  const refresh = useCallback(() => setWindow(makeTrackWindow()), []);
  return [window_, refresh] as const;
}

function usePrefersReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && window.matchMedia?.(query).matches === true);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const onChange = () => setReduced(media.matches);
    media.addEventListener?.("change", onChange);
    return () => media.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

/** Live Map page body, shared by the management (whole site) and supervisor (my sections) apps. */
export function LiveMapScreen({ siteId, title, description, sectionIds, deploymentHref, simulated, connect, webgl }: LiveMapScreenProps) {
  const { store, connection, retryAtMs } = useLivePositions(siteId, { connect });
  const reducedMotion = usePrefersReducedMotion();
  useEffect(() => {
    store.setSmooth(!reducedMotion);
  }, [store, reducedMotion]);

  const fleet = useFleetContext(sectionIds);
  const geofences = useGeofences({ limit: 200 });
  const { vehicles: all, nowMs } = useSampledVehicles(store);
  const [filter, setFilter] = useState<VehicleFilter>(SHOW_ALL);
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("vehicle");

  const [trackWindow, refreshTrackWindow] = useTrackWindow(selectedId !== null);
  const onSelect = useCallback(
    (id: string | null) => {
      if (id) refreshTrackWindow();
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id) next.set("vehicle", id);
          else next.delete("vehicle");
          return next;
        },
        { replace: true },
      );
    },
    [setParams, refreshTrackWindow],
  );

  const inScope = useMemo(() => all.filter((v) => !fleet.allowedIds || fleet.allowedIds.has(v.id)), [all, fleet.allowedIds]);
  const visible = useMemo(() => inScope.filter((v) => isVisible(v, filter, null)), [inScope, filter]);
  const selected = selectedId ? (inScope.find((v) => v.id === selectedId) ?? null) : null;
  const stale = visible.filter((v) => v.stale);

  const track = useEquipmentTrack(selectedId ?? "", trackWindow, {
    enabled: selected !== null,
    refetchInterval: TRACK_REFRESH_MS,
    placeholderData: keepPreviousData,
    retry: (count, error) => error.status !== 403 && count < 2,
  });

  // On narrow screens the panel sits below the map: bring it into view when a machine is chosen.
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selectedId && typeof window !== "undefined" && window.matchMedia?.("(max-width: 1023px)").matches) {
      asideRef.current?.scrollIntoView({ block: "nearest", behavior: reducedMotion ? "auto" : "smooth" });
    }
  }, [selectedId, reducedMotion]);

  const waitingForData = connection === "connecting" || fleet.isPending;
  const outOfScope = fleet.allowedIds !== null && fleet.allowedIds.size === 0 && !fleet.isPending;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title}
        description={description}
        badges={
          simulated ? (
            // INV-25: the mock GPS feed is simulated and labelled as such.
            <Badge variant="simulated">
              <SparklesIcon aria-hidden="true" />
              <span>Simulated GPS – demo data</span>
            </Badge>
          ) : undefined
        }
        actions={<ConnectionStatus connection={connection} retryAtMs={retryAtMs} />}
      />

      {stale.length > 0 && (
        // INV-14: silent trackers are shown as a device problem, with no operator accusation.
        <Alert variant="info">
          <SatelliteDishIcon aria-hidden="true" />
          <AlertTitle>
            No GPS signal from {stale.length === 1 ? "1 machine" : `${stale.length} machines`}
          </AlertTitle>
          <AlertDescription>
            {stale
              .slice(0, 3)
              .map((v) => `${v.code} (${lastSeenText(v, nowMs)})`)
              .join(", ")}
            {stale.length > 3 ? ` and ${stale.length - 3} more` : ""}. They are shown faded at their last known position.
          </AlertDescription>
        </Alert>
      )}

      <MapFilters filter={filter} onChange={setFilter} vehicles={inScope} />

      {/* Ref 2 layout at xl: machine list | map | machine details (details only while a machine is selected). Below xl: map, details, list. */}
      <div className="grid gap-4 xl:grid-cols-12">
        <div className={cn("relative order-1 h-[60dvh] min-h-80 overflow-hidden rounded-2xl bg-muted shadow-card ring-1 ring-border xl:order-2 xl:h-[72dvh]", selected ? "xl:col-span-5" : "xl:col-span-8")}>
          {geofences.isPending ? (
            <Skeleton className="size-full" aria-label="Loading the map" />
          ) : (
            <LiveMap
              store={store}
              geofences={geofences.data?.items ?? []}
              filter={filter}
              allowedIds={fleet.allowedIds}
              selectedId={selected?.id ?? null}
              onSelect={onSelect}
              selectedTrack={track.data}
              label={`${title}: machines and site areas`}
              webgl={webgl}
            />
          )}
        </div>

        <aside ref={asideRef} aria-label="Machine details" className={cn("order-2 flex min-w-0 flex-col gap-3 xl:order-3 xl:col-span-3", !selected && "hidden")}>
          {selected ? (
            <VehiclePanel
              vehicle={selected}
              nowMs={nowMs}
              deployment={fleet.activeDeploymentByEquipment.get(selected.id) ?? null}
              deploymentHref={deploymentHref}
              trackError={track.error}
              onClose={() => onSelect(null)}
            />
          ) : null}
        </aside>

        <SectionCard
          title={`Machines (${visible.length})`}
          icon={TruckIcon}
          className="order-3 xl:order-1 xl:col-span-4 xl:max-h-[72dvh]"
          bodyClassName="min-h-0 flex-1 overflow-y-auto px-2"
        >
          {waitingForData && visible.length === 0 ? (
            <div className="flex flex-col gap-2" aria-label="Loading machines">
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
            </div>
          ) : visible.length === 0 ? (
            <EmptyState
              icon={TruckIcon}
              title={outOfScope ? "No machines in your sections today" : inScope.length === 0 ? "No machines reporting" : "No machines match the filters"}
              description={
                outOfScope
                  ? "Machines appear here once they are released to one of your sections."
                  : inScope.length === 0
                    ? "Positions appear as soon as trackers report."
                    : "Change the type or state filters to see more."
              }
            />
          ) : (
            <VehicleList vehicles={visible} nowMs={nowMs} selectedId={selected?.id ?? null} onSelect={onSelect} />
          )}
        </SectionCard>
      </div>

      <MapLegend />
    </div>
  );
}
