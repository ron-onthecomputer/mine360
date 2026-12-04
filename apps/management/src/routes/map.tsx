import { useMe } from "@mine360/auth";
import { LiveMapScreen } from "@mine360/map";
import { appEnv } from "../app/env";

/** Shift work (Equipment tab) is where management reads a deployment's separate times (INV-01). */
const deploymentHref = (id: string) => `/equipment/shift-work?deployment=${encodeURIComponent(id)}`;

// Route module (lazy-loaded): Live Map, whole site. MapLibre loads only inside this route.
export function Component() {
  const me = useMe();
  return (
    <LiveMapScreen
      siteId={me?.site_id ?? null}
      title="Live Map"
      description="Where every machine is now, with its state, operator and last 15 minutes."
      deploymentHref={deploymentHref}
      simulated={appEnv.useMocks}
    />
  );
}
