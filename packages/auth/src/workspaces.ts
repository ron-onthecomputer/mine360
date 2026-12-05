import type { Role } from "@mine360/schemas";

export type WorkspaceId = "employee" | "supervisor" | "management" | "admin";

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

/** Dev ports from the monorepo (employee 5171 … admin 5174). Deployed apps set VITE_*_APP_URL. */
const DEV_URLS: Record<WorkspaceId, string> = {
  employee: "http://localhost:5171",
  supervisor: "http://localhost:5172",
  management: "http://localhost:5173",
  admin: "http://localhost:5174",
};

const url = (id: WorkspaceId) => env[`VITE_${id.toUpperCase()}_APP_URL`] || DEV_URLS[id];

/**
 * One-link hosting (scripts/build-portal.mjs): the four apps share one address and one session, so
 * a person who signs in to the wrong app is taken straight to their own.
 */
export const ONE_LINK = env.VITE_CLIENT_APP === "portal";

/**
 * Which app each role works in (claude.md §6; technical specification §2: storekeeper and
 * cashier screens live in the Supervisor app, by permission).
 */
export const WORKSPACES: Record<WorkspaceId, Workspace> = {
  employee: { id: "employee", name: "Employee", roles: ["employee"], url: url("employee") },
  supervisor: { id: "supervisor", name: "Supervisor", roles: ["supervisor", "storekeeper", "cashier"], url: url("supervisor") },
  management: { id: "management", name: "Management", roles: ["boss", "project_manager"], url: url("management") },
  admin: { id: "admin", name: "Admin", roles: ["platform_admin"], url: url("admin") },
};

export function workspaceForRole(role: Role): Workspace {
  const found = Object.values(WORKSPACES).find((w) => w.roles.includes(role));
  if (!found) throw new Error(`No workspace for role ${role}`);
  return found;
}

export const ROLE_LABELS: Record<Role, string> = {
  boss: "Owner",
  project_manager: "Project Manager",
  supervisor: "Section Supervisor",
  employee: "Employee",
  storekeeper: "Storekeeper",
  cashier: "Cashier",
  platform_admin: "Mine360 platform team",
};
