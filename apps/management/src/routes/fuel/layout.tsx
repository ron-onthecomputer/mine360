import { PageHeader, SubNav } from "@mine360/ui";
import { Outlet } from "react-router";

const TABS = [
  { to: "ledger", label: "Tanks and ledger" },
  { to: "machines", label: "By machine" },
  { to: "reconciliation", label: "Reconciliation" },
  { to: "requests", label: "Requests" },
];

// Route module (lazy-loaded): Fuel, with one tab per section.
export function Component() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Fuel" description="Tanks, the diesel ledger, the issued / field-recorded / estimated reconciliation, fuel by machine, and fuel requests." />
      <SubNav label="Fuel sections" items={TABS} />
      <Outlet />
    </div>
  );
}
