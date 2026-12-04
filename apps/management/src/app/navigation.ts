import type { Permission } from "@mine360/schemas";
import type { NavItem } from "@mine360/ui";
import {
  BanknoteIcon,
  CctvIcon,
  ClipboardListIcon,
  FactoryIcon,
  FileChartColumnIcon,
  FuelIcon,
  LayoutDashboardIcon,
  MapIcon,
  MessagesSquareIcon,
  SettingsIcon,
  TruckIcon,
  UsersIcon,
} from "lucide-react";

/** A navigation entry with the permission it needs (hidden without it, INV-20). */
export interface AppNavItem extends NavItem {
  permission?: Permission | readonly Permission[];
}

/** Navigation in the exact order of claude.md §6. */
export const NAV: AppNavItem[] = [
  { to: "/", label: "Overview", icon: LayoutDashboardIcon, permission: "overview.view", end: true },
  { to: "/map", label: "Live Map", icon: MapIcon, permission: "map.view" },
  { to: "/equipment", label: "Equipment", icon: TruckIcon, permission: "equipment.view" },
  { to: "/cameras", label: "Cameras", icon: CctvIcon, permission: "camera.view" },
  { to: "/project-control", label: "Project control", icon: ClipboardListIcon, permission: "shift.view" },
  { to: "/production", label: "Production", icon: FactoryIcon, permission: "production.view" },
  { to: "/cash", label: "Cash", icon: BanknoteIcon, permission: "cash.view" },
  { to: "/fuel", label: "Fuel", icon: FuelIcon, permission: "fuel.view" },
  { to: "/people", label: "People", icon: UsersIcon, permission: "people.view" },
  { to: "/reports", label: "Reports", icon: FileChartColumnIcon, permission: "report.view" },
  { to: "/chat", label: "Site chat", icon: MessagesSquareIcon, permission: "chat.use" },
  { to: "/settings", label: "Settings", icon: SettingsIcon, permission: "settings.manage" },
];
