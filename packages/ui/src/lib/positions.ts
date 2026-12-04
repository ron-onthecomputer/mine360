import type { Role } from "@mine360/schemas";

/** Short position names for people (chat, accounts). Colour never stands alone: icon and words too (§5). */
export const POSITION_LABELS: Record<Role, string> = {
  boss: "Owner / Boss",
  project_manager: "Project Manager",
  supervisor: "Section Supervisor",
  storekeeper: "Fuel Controller",
  cashier: "Cashier",
  employee: "Employee",
  platform_admin: "Mine360 team",
};

/** Supervisors, the Project Manager and bosses stand out from general employees (ADD-33). */
export function isLeader(role: Role): boolean {
  return role === "boss" || role === "project_manager" || role === "supervisor";
}
