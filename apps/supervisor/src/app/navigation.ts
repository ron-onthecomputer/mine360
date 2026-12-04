import type { Permission } from "@mine360/schemas";
import type { NavItem } from "@mine360/ui";
import {
  BanknoteIcon,
  CalendarDaysIcon,
  CalendarPlusIcon,
  ClipboardCheckIcon,
  ClipboardPenIcon,
  ContactRoundIcon,
  ClipboardListIcon,
  Clock3Icon,
  EllipsisIcon,
  FilePenIcon,
  FuelIcon,
  GaugeIcon,
  ListChecksIcon,
  MapIcon,
  MessagesSquareIcon,
  UserCogIcon,
  MessageSquareWarningIcon,
  TruckIcon,
  WrenchIcon,
} from "lucide-react";

/** A navigation entry with the permission it needs (hidden without it, INV-20). */
export interface AppNavItem extends NavItem {
  permission?: Permission | readonly Permission[];
}

/** Navigation in the exact order of claude.md §6. */
export const NAV: AppNavItem[] = [
  { to: "/", label: "Shift board", icon: CalendarDaysIcon, permission: "shift.view", end: true },
  { to: "/attendance", label: "Attendance", icon: ClipboardCheckIcon, permission: "attendance.view" },
  { to: "/deployments", label: "Deployments", icon: TruckIcon, permission: "deployment.view" },
  { to: "/cash", label: "Cash", icon: BanknoteIcon, permission: "cash.view" },
  { to: "/map", label: "Map", icon: MapIcon, permission: "map.view" },
  { to: "/chat", label: "Site chat", icon: MessagesSquareIcon, permission: "chat.use" },
  { to: "/more", label: "More", icon: EllipsisIcon },
];

/** The pages under More (claude.md §6). */
export const MORE_NAV: AppNavItem[] = [
  { to: "/shift/plan", label: "Plan a shift", icon: CalendarPlusIcon, permission: "shift.plan" },
  { to: "/crew", label: "Crew list and tasks", icon: ContactRoundIcon, permission: "attendance.view" },
  { to: "/more/checklists", label: "Checklists", icon: ClipboardPenIcon, permission: "attendance.view" },
  { to: "/more/machines", label: "Machines", icon: WrenchIcon, permission: "equipment.view" },
  { to: "/more/inspections", label: "Inspections", icon: ListChecksIcon, permission: "deployment.view" },
  { to: "/more/requests", label: "Requests", icon: ClipboardListIcon, permission: ["request.create", "request.escalate"] as const },
  { to: "/more/fuel", label: "Fuel by machine", icon: GaugeIcon, permission: "fuel.view" },
  { to: "/more/fuel-requests", label: "Fuel requests", icon: FuelIcon, permission: ["fuel.request", "fuel.view"] as const },
  { to: "/more/delay-notes", label: "Delay notes", icon: Clock3Icon, permission: "field_report.create" },
  { to: "/more/problem-reports", label: "Problem reports", icon: MessageSquareWarningIcon, permission: "field_report.create" },
  { to: "/more/accounts", label: "Crew accounts", icon: UserCogIcon, permission: "user.manage.crew" },
  { to: "/more/corrections", label: "Corrections", icon: FilePenIcon, permission: ["correction.request", "correction.decide"] as const },
];
