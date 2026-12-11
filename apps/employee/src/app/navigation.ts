import type { Permission } from "@mine360/schemas";
import type { NavItem } from "@mine360/ui";
import {
  CalendarDaysIcon,
  ChefHatIcon,
  ClipboardListIcon,
  HardHatIcon,
  HistoryIcon,
  MessagesSquareIcon,
  MessageSquareWarningIcon,
  TruckIcon,
  WalletCardsIcon,
} from "lucide-react";

/** A navigation entry with the permission it needs (hidden without it, INV-20). */
export interface AppNavItem extends NavItem {
  permission?: Permission | readonly Permission[];
}

/** Navigation in the exact order of claude.md §6. */
export const NAV: AppNavItem[] = [
  { to: "/", label: "Today", icon: CalendarDaysIcon, permission: ["deployment.view", "clock.self"] as const, end: true },
  { to: "/my-work", label: "My work", icon: HardHatIcon, permission: "deployment.view" },
  // Role scope v2: Requests = food / PPE / tools / help requests plus receipts (docs/role-scope.md §3).
  { to: "/requests", label: "Requests", icon: ClipboardListIcon, permission: ["request.create", "receipt.upload"] as const },
  { to: "/report-problem", label: "Report problem", icon: MessageSquareWarningIcon, permission: "field_report.create" },
  { to: "/history", label: "History", icon: HistoryIcon, permission: "clock.self" },
  // ADD-74: only the employee's own pay, from approved pay runs.
  { to: "/my-pay", label: "My pay", icon: WalletCardsIcon, permission: "clock.self" },
  { to: "/chat", label: "Site chat", icon: MessagesSquareIcon, permission: "chat.use" },
  // ADD-49: the gate guard's own home, under its own permission (no worker screens).
  { to: "/trips", label: "Trip counter", icon: TruckIcon, permission: "trip.count" },
  // additions.md §L (CQ-85): the cook's own home, under its own permission.
  { to: "/kitchen", label: "Kitchen", icon: ChefHatIcon, permission: "kitchen.cook" },
];
