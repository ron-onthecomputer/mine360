import type { Permission } from "@mine360/schemas";
import type { GroupPage as UiGroupPage, NavGroup as UiNavGroup, NavItem, SubNavItem } from "@mine360/ui";
import {
  CctvIcon,
  ClipboardListIcon,
  FileChartColumnIcon,
  GavelIcon,
  HardHatIcon,
  LayoutDashboardIcon,
  MapPinnedIcon,
  SettingsIcon,
  SirenIcon,
  WalletIcon,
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

/** Any of these opens the Shift area. */
export const SHIFT_PERMISSIONS: readonly Permission[] = [...new Set(SHIFT_TABS.flatMap((t) => (typeof t.permission === "string" ? [t.permission] : t.permission)))];

/** A page in a sidebar group, with the permission it needs (hidden without it, INV-20). */
export type GroupPage = UiGroupPage<Permission | readonly Permission[]>;
type NavGroup = UiNavGroup<Permission | readonly Permission[]>;

const WEEKLY_BUDGET: readonly Permission[] = ["budget.plan", "budget.approve", "cash.release"];
const CREW_REQUESTS: readonly Permission[] = ["request.create", "request.escalate", "request.decide"];

/**
 * ADD-84: the Site manager's navigation follows the day: Overview, Plans, Today's Work, Expenses
 * (additions.md §L), Authority Metrics, Cameras, GPS & Locations, Reports, Setup and the Attention Centre
 * (in Help's place, 2026-12-11). Pages keep their addresses; a group
 * owns the paths of its pages (the most precise match wins, so /fuel/requests is Authority Metrics
 * while the rest of /fuel is Today's Work).
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    icon: LayoutDashboardIcon,
    pages: [
      { to: "/", label: "Dashboard", end: true, permission: "overview.view" },
    ],
  },
  {
    label: "Plans",
    icon: ClipboardListIcon,
    pages: [
      { to: "/plans", label: "Today's plans", permission: "shift.view" },
      { to: "/production", label: "Ore day plan", end: true, permission: "production.view" },
      { to: "/project-control", label: "Shift targets and handovers", permission: "shift.view" },
      { to: "/cash/budget", label: "Weekly requirements", permission: WEEKLY_BUDGET },
      { to: "/shift/plan", label: "Plan a shift", permission: "shift.plan" },
      { to: "/kitchen", label: "Kitchen", end: true, permission: ["kitchen.manage", "kitchen.stores"] },
    ],
  },
  {
    label: "Today's Work",
    icon: HardHatIcon,
    pages: [
      { to: "/shift", label: "Shift", permission: SHIFT_PERMISSIONS },
      { to: "/deployments", label: "Deployments", permission: "deployment.view" },
      { to: "/production/stockpile", label: "Stockpile", permission: "production.view" },
      { to: "/production/wash-plant", label: "Wash plant", permission: "production.view" },
      { to: "/production/clean", label: "Clean production", permission: "production.view" },
      { to: "/fuel", label: "Fuel", permission: "fuel.view" },
      { to: "/chat", label: "Site chat", permission: "chat.use" },
    ],
  },
  {
    // additions.md §L: what the site spends: cash, salaries, rented machines and the kitchen.
    label: "Expenses",
    icon: WalletIcon,
    pages: [
      { to: "/cash", label: "Cash requests", end: true, permission: "cash.view" },
      { to: "/cash/book", label: "Cash book", permission: "cash.view" },
      { to: "/pay", label: "Pay", permission: ["pay.manage", "pay.pay"] },
      { to: "/equipment/hire", label: "Rented machines", permission: "equipment.view" },
      { to: "/kitchen/costs", label: "Kitchen costs", permission: ["kitchen.manage", "kitchen.stores"] },
    ],
  },
  {
    label: "Authority Metrics",
    icon: GavelIcon,
    pages: [
      { to: "/fuel/requests", label: "Fuel requests", permission: "fuel.view" },
      { to: "/shift/requests", label: "Crew requests", permission: CREW_REQUESTS },
    ],
  },
  { label: "Cameras", icon: CctvIcon, pages: [{ to: "/cameras", label: "Cameras", permission: "camera.view" }] },
  { label: "GPS & Locations", icon: MapPinnedIcon, pages: [{ to: "/map", label: "Live Map", permission: "map.view" }] },
  {
    label: "Reports",
    icon: FileChartColumnIcon,
    pages: [
      { to: "/reports", label: "Reports", end: true, permission: "report.view" },
      { to: "/reports/team", label: "Team performance", permission: "people.view" },
      { to: "/production/funnel", label: "Production funnel", permission: "production.view" },
      { to: "/fuel/reconciliation", label: "Fuel reconciliation", permission: "fuel.view" },
      { to: "/equipment/reports", label: "Equipment reports", permission: "equipment.view" },
    ],
  },
  {
    label: "Setup",
    icon: SettingsIcon,
    pages: [
      { to: "/people", label: "People", permission: "people.view" },
      { to: "/equipment", label: "Equipment", permission: "equipment.view" },
      { to: "/settings", label: "Site rules", permission: "settings.manage" },
    ],
  },
  // The Attention Centre takes the place of Help (the user's request, 2026-12-11).
  { label: "Attention Centre", icon: SirenIcon, pages: [{ to: "/attention", label: "Attention Centre", permission: "overview.view" }] },
];

/** Every page, for "first page this user may open" redirects. */
export const ALL_PAGES: AppNavItem[] = NAV_GROUPS.flatMap((g) => g.pages.map((p) => ({ ...p, icon: g.icon })));
