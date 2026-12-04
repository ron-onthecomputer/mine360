import { filterByPermission, useMe } from "@mine360/auth";
import { ACTION_TILE_CLASS, EmptyState, PageHeader } from "@mine360/ui";
import { ChevronRightIcon } from "lucide-react";
import { Link } from "react-router";
import { MORE_NAV } from "../app/navigation";

// Route module (lazy-loaded): More — the pages that do not fit in the top navigation.
export function Component() {
  const items = filterByPermission(useMe(), MORE_NAV);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="More" />
      {items.length === 0 ? (
        <EmptyState title="Nothing else for your role" />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.to}>
              <Link
                to={item.to}
                className={ACTION_TILE_CLASS}
              >
                <item.icon aria-hidden="true" className="size-6" />
                <span className="flex-1">{item.label}</span>
                <ChevronRightIcon aria-hidden="true" className="size-5 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
