import { useEffect, useState } from "react";
import type { LivePositionsStore, VehicleSample } from "./positions-store";

/**
 * A React copy of the fleet for lists and panels, refreshed at most once per `intervalMs`
 * (default 1 s). The map itself never waits for this: it reads the store in its frame loop.
 */
export function useSampledVehicles(store: LivePositionsStore, intervalMs = 1000, now: () => number = Date.now): { vehicles: VehicleSample[]; nowMs: number } {
  const [state, setState] = useState(() => ({ vehicles: store.sample(now()), nowMs: now() }));

  useEffect(() => {
    let last = 0;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const update = () => {
      pending = null;
      last = now();
      setState({ vehicles: store.sample(last), nowMs: last });
    };
    // Data changes refresh soon (throttled); time passing refreshes durations every interval.
    const unsubscribe = store.subscribe(() => {
      if (pending) return;
      pending = setTimeout(update, Math.max(0, intervalMs - (now() - last)));
    });
    const timer = setInterval(update, intervalMs);
    return () => {
      unsubscribe();
      clearInterval(timer);
      if (pending) clearTimeout(pending);
    };
  }, [store, intervalMs, now]);

  return state;
}
