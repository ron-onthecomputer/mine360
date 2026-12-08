import { filterByPermission, useMe } from "@mine360/auth";
import { SubNav } from "@mine360/ui";
import { Outlet } from "react-router";
import { SHIFT_TABS } from "../../app/navigation";

// Route module (lazy-loaded): Shift (ADD-37), one tab per part of the shift, shown by permission
// (INV-20). Each tab has its own heading.
export function Component() {
  const tabs = filterByPermission(useMe(), SHIFT_TABS);
  return (
    <div className="flex flex-col gap-4">
      {tabs.length > 1 ? <SubNav label="Shift sections" items={tabs} /> : null}
      <Outlet />
    </div>
  );
}
