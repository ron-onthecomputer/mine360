import { DevicesTable } from "../../features/devices/components/devices-table";

const KINDS = ["camera"] as const;

// Route module (lazy-loaded): the "Cameras" tab.
export function Component() {
  return <DevicesTable caption="Cameras" kinds={KINDS} />;
}
