import { useMe } from "@mine360/auth";
import { LiveMapScreen } from "@mine360/map";
import { appEnv } from "../app/env";

const deploymentHref = (id: string) => `/deployments/${encodeURIComponent(id)}`;

// Route module (lazy-loaded): Map of the machines deployed today in my sections.
export function Component() {
  const me = useMe();
  return (
    <LiveMapScreen
      siteId={me?.site_id ?? null}
      title="Map"
      description="Machines deployed today in your sections."
      sectionIds={me?.section_ids ?? []}
      deploymentHref={deploymentHref}
      simulated={appEnv.useMocks}
    />
  );
}
