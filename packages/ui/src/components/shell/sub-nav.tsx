import { NavLink } from "react-router";
import { cn } from "../../lib/utils";

export interface SubNavItem {
  to: string;
  label: string;
  /** Match the path exactly (a tab whose path is the parent of the others). */
  end?: boolean;
}

/**
 * Page sub-navigation (Equipment, Fuel, Devices): underlined "line" tabs (MASTER.md v2 §6). The
 * active tab is marked by an accent-blue underline and bold text, never colour alone.
 */
export function SubNav({ label, items, className }: { label: string; items: SubNavItem[]; className?: string }) {
  return (
    <nav aria-label={label} className={className}>
      <ul className="flex flex-wrap gap-x-4 border-b border-border">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  "-mb-px inline-flex h-control items-center border-b-2 border-transparent text-sm font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground motion-reduce:transition-none",
                  isActive && "border-accent-blue font-semibold text-foreground",
                )
              }
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
