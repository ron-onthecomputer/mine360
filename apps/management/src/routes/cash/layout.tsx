import { filterByPermission, useMe } from "@mine360/auth";
import { SubNav } from "@mine360/ui";
import { Outlet } from "react-router";
import { CASH_TABS } from "../../app/navigation";

// Route module (lazy-loaded): Cash (INV-17) with its Weekly budget (ADD-38), tabs shown by permission (INV-20).
export function Component() {
  const tabs = filterByPermission(useMe(), CASH_TABS);
  return (
    <div className="flex flex-col gap-4">
      {tabs.length > 1 ? <SubNav label="Cash sections" items={tabs} /> : null}
      <Outlet />
    </div>
  );
}
