import { filterByPermission, useMe } from "@mine360/auth";
import { SubNav } from "@mine360/ui";
import { Outlet } from "react-router";
import { PRODUCTION_TABS } from "../../app/navigation";

// Route module (lazy-loaded): Production plan (ADD-42), one tab per part.
export function Component() {
  const tabs = filterByPermission(useMe(), PRODUCTION_TABS);
  return (
    <div className="flex flex-col gap-4">
      {tabs.length > 1 ? <SubNav label="Production plan sections" items={tabs} /> : null}
      <Outlet />
    </div>
  );
}
