import { DevicesTable } from "../../features/devices/components/devices-table";

const KINDS = ["gps_tracker", "phone"] as const;

// Route module (lazy-loaded): the "GPS trackers & phones" tab.
export function Component() {
  return <DevicesTable caption="GPS trackers and phones" kinds={KINDS} />;
}
