import { useMe } from "@mine360/auth";
import { LiveMapScreen } from "@mine360/map";
import { appEnv } from "../app/env";

// Route module (lazy-loaded): GPS & Locations (ADD-85), read only. MapLibre loads only inside this route.
export function Component() {
  const me = useMe();
  return (
    <LiveMapScreen
      siteId={me?.site_id ?? null}
      title="Live Map"
      description="Where each machine's GPS tracker last reported it. A machine's assigned work area is not a live position; a tracker that stops reporting shows as stale."
      simulated={appEnv.useMocks}
    />
  );
}
