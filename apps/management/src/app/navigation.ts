import type { Permission } from "@mine360/schemas";
import type { NavItem, SubNavItem } from "@mine360/ui";
import {
  BanknoteIcon,
  CalendarDaysIcon,
  CctvIcon,
  ClipboardListIcon,
  FactoryIcon,
  FileChartColumnIcon,
  FuelIcon,
  LayoutDashboardIcon,
  MapIcon,
  MessagesSquareIcon,
  SendIcon,
  SirenIcon,
  SettingsIcon,
  TruckIcon,
  UsersIcon,
} from "lucide-react";

/** A navigation entry with the permission it needs (hidden without it, INV-20). */
export interface AppNavItem extends NavItem {
  permission?: Permission | readonly Permission[];
}

/** A Shift tab with the permission it needs (hidden without it, INV-20). */
export interface ShiftTab extends SubNavItem {
  permission: Permission | readonly Permission[];
}

/**
 * ADD-37: the section supervisor's screens, now the Site manager's. The Fuel Controller sees only
 * the field reports (problem reports and delay notes, which use the offline outbox, INV-22).
 */
export const SHIFT_TABS: ShiftTab[] = [
  { to: "/shift", label: "Board", end: true, permission: "shift.view" },
  { to: "/shift/attendance", label: "Attendance", permission: "attendance.view" },
  { to: "/shift/crew", label: "Crew and tasks", permission: "attendance.view" },
  { to: "/shift/checklists", label: "Checklists", permission: "attendance.view" },
  { to: "/shift/inspections", label: "Inspections", permission: "deployment.view" },
  { to: "/shift/requests", label: "Requests", permission: ["request.create", "request.escalate", "request.decide"] },
  { to: "/shift/delay-notes", label: "Delay notes", permission: "field_report.create" },
  { to: "/shift/problem-reports", label: "Problem reports", permission: "field_report.create" },
  { to: "/shift/close", label: "Close the shift", permission: "shift.close" },
];

/** ADD-38: Cash › Requests and Cash › Weekly budget (the cashier sees the budget they release against). */
export const CASH_TABS: ShiftTab[] = [
  { to: "/cash", label: "Requests", end: true, permission: "cash.view" },
  { to: "/cash/budget", label: "Weekly budget", permission: ["budget.plan", "budget.approve", "cash.release"] },
];

/** ADD-42: Production plan › Daily plan, Stockpile, Wash plant and Funnel. */
export const PRODUCTION_TABS: ShiftTab[] = [
  { to: "/production", label: "Daily plan", end: true, permission: "production.view" },
  { to: "/production/stockpile", label: "Stockpile", permission: "production.view" },
  { to: "/production/wash-plant", label: "Wash plant", permission: "production.view" },
  { to: "/production/funnel", label: "Funnel", permission: "production.view" },
];

/** Any of these opens the Shift area. */
export const SHIFT_PERMISSIONS: readonly Permission[] = [...new Set(SHIFT_TABS.flatMap((t) => (typeof t.permission === "string" ? [t.permission] : t.permission)))];

/**
 * Navigation in the order of claude.md §6, with the Attention Centre (every open problem in one
 * table) and ADD-37's Shift and Deployments after the Overview: Site managers run the shift from here.
 */
export const NAV: AppNavItem[] = [
  { to: "/", label: "Overview", icon: LayoutDashboardIcon, permission: "overview.view", end: true },
  { to: "/attention", label: "Attention Centre", icon: SirenIcon, permission: "overview.view" },
  { to: "/shift", label: "Shift", icon: CalendarDaysIcon, permission: SHIFT_PERMISSIONS },
  { to: "/deployments", label: "Deployments", icon: SendIcon, permission: "deployment.view" },
  { to: "/map", label: "Live Map", icon: MapIcon, permission: "map.view" },
  { to: "/equipment", label: "Equipment", icon: TruckIcon, permission: "equipment.view" },
  { to: "/cameras", label: "Cameras", icon: CctvIcon, permission: "camera.view" },
  { to: "/project-control", label: "Project control", icon: ClipboardListIcon, permission: "shift.view" },
  { to: "/production", label: "Production plan", icon: FactoryIcon, permission: "production.view" },
  { to: "/cash", label: "Cash", icon: BanknoteIcon, permission: "cash.view" },
  { to: "/fuel", label: "Fuel", icon: FuelIcon, permission: "fuel.view" },
  { to: "/people", label: "People", icon: UsersIcon, permission: "people.view" },
  { to: "/reports", label: "Reports", icon: FileChartColumnIcon, permission: "report.view" },
  { to: "/chat", label: "Site chat", icon: MessagesSquareIcon, permission: "chat.use" },
  { to: "/settings", label: "Settings", icon: SettingsIcon, permission: "settings.manage" },
];
