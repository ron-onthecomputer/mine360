import type { Role } from "@mine360/schemas";

/** Short position names for people (chat, accounts). Colour never stands alone: icon and words too (§5). */
export const POSITION_LABELS: Record<Role, string> = {
  boss: "Owner / Boss",
  site_manager: "Site manager",
  storekeeper: "Fuel Controller",
  cashier: "Cashier",
  employee: "Employee",
  guard: "Gate guard",
  cook: "Cook",
  platform_admin: "Mine360 team",
};

/** Site managers and bosses stand out from general employees (ADD-33, ADD-37). */
export function isLeader(role: Role): boolean {
  return role === "boss" || role === "site_manager";
}
