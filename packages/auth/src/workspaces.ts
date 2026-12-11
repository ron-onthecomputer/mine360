import type { Role } from "@mine360/schemas";

export type WorkspaceId = "employee" | "supervisor" | "management" | "executive" | "admin";

export interface Workspace {
  id: WorkspaceId;
  /** "Employee", "Supervisor"… */
  name: string;
  /** Roles whose home is this app. */
  roles: readonly Role[];
  /** Absolute URL of the app (VITE_<ID>_APP_URL, defaulting to the local dev port). */
  url: string;
}

const env = import.meta.env as Record<string, string | undefined>;

/** Dev ports from the monorepo (employee 5171 … admin 5174, executive 5175). Deployed apps set VITE_*_APP_URL. */
const DEV_URLS: Record<WorkspaceId, string> = {
  employee: "http://localhost:5171",
  supervisor: "http://localhost:5172",
  management: "http://localhost:5173",
  admin: "http://localhost:5174",
  executive: "http://localhost:5175",
};

const url = (id: WorkspaceId) => env[`VITE_${id.toUpperCase()}_APP_URL`] || DEV_URLS[id];

/**
 * One-link hosting (scripts/build-portal.mjs): the apps share one address and one session, so
 * a person who signs in to the wrong app is taken straight to their own.
 */
export const ONE_LINK = env.VITE_CLIENT_APP === "portal";

/**
 * Which app each role works in (claude.md §6). ADD-37: the Site manager, the Fuel Controller
 * (storekeeper) and the cashier all work in Management, by permission. The Supervisor app is
 * retired: no role belongs to it, and it only points people to Management. ADD-59: the Boss works in
 * the Executive portal.
 */
export const WORKSPACES: Record<WorkspaceId, Workspace> = {
  // additions.md §L (CQ-85): the cook works in the Employee app, like the gate guard.
  employee: { id: "employee", name: "Employee", roles: ["employee", "guard", "cook"], url: url("employee") },
  supervisor: { id: "supervisor", name: "Supervisor", roles: [], url: url("supervisor") },
  management: { id: "management", name: "Management", roles: ["site_manager", "storekeeper", "cashier"], url: url("management") },
  executive: { id: "executive", name: "Executive", roles: ["boss"], url: url("executive") },
  admin: { id: "admin", name: "Admin", roles: ["platform_admin"], url: url("admin") },
};

export function workspaceForRole(role: Role): Workspace {
  const found = Object.values(WORKSPACES).find((w) => w.roles.includes(role));
  if (!found) throw new Error(`No workspace for role ${role}`);
  return found;
}

export const ROLE_LABELS: Record<Role, string> = {
  boss: "Owner",
  site_manager: "Site manager",
  employee: "Employee",
  storekeeper: "Fuel Controller",
  cashier: "Cashier",
  guard: "Gate guard",
  cook: "Cook",
  platform_admin: "Mine360 platform team",
};
