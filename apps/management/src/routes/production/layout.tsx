import { Outlet } from "react-router";

// Route module (lazy-loaded). ADD-84: its pages sit in different sidebar groups, so the group bar
// above the page replaces the old tabs.
export function Component() {
  return <Outlet />;
}
