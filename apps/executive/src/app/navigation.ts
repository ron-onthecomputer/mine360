import type { Permission } from "@mine360/schemas";
import type { NavItem } from "@mine360/ui";
import { BanknoteIcon, CalendarRangeIcon, GavelIcon, LayoutDashboardIcon, TriangleAlertIcon, TruckIcon } from "lucide-react";

/** A navigation entry with the permission it needs (hidden without it, INV-20). */
export interface AppNavItem extends NavItem {
  permission?: Permission | readonly Permission[];
}

/**
 * ADD-59: the Executive portal. The summary first (ADD-54), then the Boss's decisions (budget lines,
 * cash over budget, fuel beyond plan), then the evidence behind the summary (SCP-02).
 */
export const NAV: AppNavItem[] = [
  { to: "/", label: "Summary", icon: LayoutDashboardIcon, permission: "executive.view", end: true },
  { to: "/decisions", label: "Decisions", icon: GavelIcon, permission: ["budget.approve", "cash.approve", "fuel.request.decide"] },
  { to: "/machines", label: "Machines", icon: TruckIcon, permission: "executive.view" },
  { to: "/cash", label: "Cash", icon: BanknoteIcon, permission: "executive.view" },
  { to: "/plan", label: "Plan and forecast", icon: CalendarRangeIcon, permission: "production.view" },
  { to: "/problems", label: "Problems", icon: TriangleAlertIcon, permission: "overview.view" },
];
