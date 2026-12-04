import { useMe } from "@mine360/auth";
import { panelClass, Skeleton } from "@mine360/ui";
import { lazy, Suspense, useCallback } from "react";
import { Link, useNavigate } from "react-router";

// Lazy: MapLibre stays out of the shift board's first load (claude.md §4).
const MiniLiveMap = lazy(() => import("@mine360/map").then((m) => ({ default: m.MiniLiveMap })));

/** A simple live map on the home screen; the Map tab has the full map of my sections. */
export function SectionMap() {
  const me = useMe();
  const navigate = useNavigate();
  const open = useCallback((id: string) => navigate(`/map?vehicle=${encodeURIComponent(id)}`), [navigate]);
  return (
    <section aria-label="Section map" className={panelClass("card", "flex flex-col gap-2")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-medium">Section map</h3>
        <Link to="/map" className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">
          Open the map
        </Link>
      </div>
      <Suspense fallback={<Skeleton className="h-72 w-full" aria-label="Loading the map" />}>
        <MiniLiveMap siteId={me?.site_id ?? null} onOpenVehicle={open} />
      </Suspense>
    </section>
  );
}
