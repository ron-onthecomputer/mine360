import type { Permission } from "@mine360/schemas";
import type { NavItem } from "@mine360/ui";
import {
  Building2Icon,
  HeartPulseIcon,
  MilestoneIcon,
  ScrollTextIcon,
  SmartphoneIcon,
  ToggleRightIcon,
} from "lucide-react";

/** A navigation entry with the permission it needs (hidden without it, INV-20). */
export interface AppNavItem extends NavItem {
  permission?: Permission | readonly Permission[];
}

/** Navigation in the exact order of claude.md §6. */
export const NAV: AppNavItem[] = [
  { to: "/", label: "Health", icon: HeartPulseIcon, permission: "platform.health", end: true },
  { to: "/devices", label: "Devices", icon: SmartphoneIcon, permission: "platform.devices" },
  { to: "/tenants", label: "Tenants & users", icon: Building2Icon, permission: "platform.tenants" },
  { to: "/audit", label: "Audit", icon: ScrollTextIcon, permission: "platform.audit" },
  { to: "/flags", label: "Feature flags", icon: ToggleRightIcon, permission: "platform.flags" },
  // After the §6 items (their order is unchanged): planned features, labelled Roadmap (INV-25).
  { to: "/roadmap", label: "Roadmap", icon: MilestoneIcon },
];
