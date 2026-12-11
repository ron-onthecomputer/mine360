import { usePermission } from "@mine360/auth";
import { harareToday } from "@mine360/domain";
import { PageHeader } from "@mine360/ui";
import { Stores } from "./kitchen-page";

/**
 * Expenses › Kitchen costs (ADD-72, additions.md §L): the kitchen stores with each item's price, the
 * stock lines (received by the storekeeper, issued to the kitchen) and what is not priced yet. The
 * meals and their estimated cost are on Plans › Kitchen.
 */
export function KitchenCostsPage() {
  const canKeepStores = usePermission(["kitchen.manage", "kitchen.stores"]);
  const canAddItems = usePermission("kitchen.manage");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Kitchen costs" />
      <Stores date={harareToday()} canManage={canKeepStores} canAddItems={canAddItems} />
    </div>
  );
}
