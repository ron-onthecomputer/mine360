import { PageHeader, SubNav } from "@mine360/ui";
import { Outlet } from "react-router";

const TABS = [
  { to: "trackers", label: "GPS trackers & phones" },
  { to: "cameras", label: "Cameras" },
];

// Route module (lazy-loaded): Devices, with one tab per section.
export function Component() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Devices" description="GPS trackers, phones and cameras, with when each was last seen." />
      <SubNav label="Devices sections" items={TABS} />
      <Outlet />
    </div>
  );
}
