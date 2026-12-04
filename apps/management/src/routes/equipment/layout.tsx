import { PageHeader, SubNav } from "@mine360/ui";
import { Outlet } from "react-router";

const TABS = [
  { to: "register", label: "Register" },
  { to: "allocations", label: "Allocations" },
  { to: "shift-work", label: "Shift work" },
  { to: "reports", label: "Reports" },
];

// Route module (lazy-loaded): Equipment, with one tab per section.
export function Component() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Equipment" description="The machine register, allocations, shift work and equipment reports." />
      <SubNav label="Equipment sections" items={TABS} />
      <Outlet />
    </div>
  );
}
