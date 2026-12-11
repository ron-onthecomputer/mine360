import type { Permission } from "@mine360/schemas";
import type { GroupPage as UiGroupPage, NavGroup as UiNavGroup, NavItem } from "@mine360/ui";
import {
  BanknoteIcon,
  CctvIcon,
  ClipboardListIcon,
  FactoryIcon,
  FileChartColumnIcon,
  GavelIcon,
  LayoutDashboardIcon,
  MapPinnedIcon,
  TruckIcon,
} from "lucide-react";

/** A navigation entry with the permission it needs (hidden without it, INV-20). */
export interface AppNavItem extends NavItem {
  permission?: Permission | readonly Permission[];
}

export type GroupPage = UiGroupPage<Permission | readonly Permission[]>;
type NavGroup = UiNavGroup<Permission | readonly Permission[]>;

export const DECISION_PERMISSIONS: readonly Permission[] = ["budget.approve", "cash.approve", "fuel.request.decide", "pay.approve"];

/**
 * ADD-85: the Executive's navigation: Overview, Plans, Authority Metrics, Production, Expenses
 * (additions.md §L), Equipment, Cameras, GPS & Locations and Reports (Help removed 2026-12-11). Read-heavy: the Executive
 * inspects detail and decides; routine editing stays in Management (the server enforces it).
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    icon: LayoutDashboardIcon,
    pages: [
      { to: "/", label: "Summary", end: true, permission: "executive.view" },
      { to: "/problems", label: "Where performance is lost", permission: "overview.view" },
    ],
  },
  {
    label: "Plans",
    icon: ClipboardListIcon,
    pages: [
      { to: "/plans", label: "The five plans", permission: "production.view" },
      { to: "/plan", label: "Plan and forecast", permission: "production.view" },
    ],
  },
  { label: "Authority Metrics", icon: GavelIcon, pages: [{ to: "/decisions", label: "Decisions", permission: DECISION_PERMISSIONS }] },
  { label: "Production", icon: FactoryIcon, pages: [{ to: "/production", label: "Production", permission: "executive.view" }] },
  {
    // additions.md §L: Money & Resources is now Expenses.
    label: "Expenses",
    icon: BanknoteIcon,
    pages: [
      { to: "/cash", label: "Cash", permission: "executive.view" },
      { to: "/cash-book", label: "Cash book", permission: "executive.view" },
      { to: "/pay", label: "Pay", permission: "pay.approve" },
    ],
  },
  { label: "Equipment", icon: TruckIcon, pages: [{ to: "/machines", label: "Who ran each machine", permission: "executive.view" }] },
  { label: "Cameras", icon: CctvIcon, pages: [{ to: "/cameras", label: "Cameras", permission: "camera.view" }] },
  { label: "GPS & Locations", icon: MapPinnedIcon, pages: [{ to: "/map", label: "Live Map", permission: "map.view" }] },
  { label: "Reports", icon: FileChartColumnIcon, pages: [{ to: "/reports", label: "Reports", permission: "report.view" }] },
];

/** Every page, for "first page this user may open" redirects. */
export const ALL_PAGES: AppNavItem[] = NAV_GROUPS.flatMap((g) => g.pages.map((p) => ({ ...p, icon: g.icon })));
