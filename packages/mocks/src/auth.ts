import { SITE_WIDE_ROLES, type Me, type Permission, type Role } from "@mine360/schemas";
import type { MockDb, Person } from "./types";

/** Demo password for every mock user. Mocks only — never used against a real server. */
export const DEMO_PASSWORD = "demo";

export const ACCESS_TOKEN_TTL_S = 10 * 60;
export const REFRESH_COOKIE = "mine360_mock_refresh";

/** Permissions per role, from the technical specification §20.1 (CONTRACT-PROPOSAL vocabulary). */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  boss: [
    "overview.view", "map.view", "shift.view", "equipment.view", "deployment.view", "attendance.view",
    "camera.view", "fuel.view", "cash.view", "cash.approve", "production.view", "correction.decide",
    "people.view", "report.view", "report.export", "chat.use"],
  // Role scope v2 (docs/role-scope.md): the PM decides fuel and shift requests; supervisors request
  // fuel (never issue it, SCP-10), make crew requests, inspect and close the shift; employees
  // request for themselves and complete their checklists.
  project_manager: [
    "overview.view", "map.view", "shift.view", "shift.target", "equipment.view", "equipment.register.edit", "equipment.add", "cost.record", "income.record",
    "equipment.operating_profile.edit", "deployment.view", "deployment.release", "deployment.actions",
    "attendance.view", "attendance.mark", "camera.view", "camera.review", "fuel.view", "fuel.issue", "fuel.count", "cash.view",
    "cash.request", "cash.approve", "receipt.upload", "production.view", "production.record",
    "correction.request", "correction.decide", "field_report.create", "people.view", "report.view",
    "report.export", "settings.manage", "fuel.request.decide", "request.create", "request.decide", "inspection.record", "problem.resolve", "receipt.verify", "user.manage", "chat.use"],
  supervisor: [
    "overview.view", "map.view", "shift.view", "shift.plan", "equipment.view", "equipment.operating_profile.edit",
    "deployment.view", "deployment.release", "deployment.actions", "attendance.view", "attendance.mark",
    "clock.self", "camera.view", "fuel.view", "cash.view", "cash.request", "receipt.upload",
    "production.view", "production.record", "correction.request", "correction.decide", "field_report.create",
    "fuel.request", "request.create", "request.escalate", "inspection.record", "shift.close", "problem.resolve", "user.manage.crew", "chat.use",
    "equipment.add", "task.assign"],
  employee: [
    "deployment.view", "clock.self", "cash.view", "cash.request", "receipt.upload", "correction.request",
    "field_report.create", "request.create", "checklist.self", "chat.use"],
  storekeeper: ["equipment.view", "deployment.view", "fuel.view", "fuel.issue", "fuel.count", "field_report.create", "chat.use"],
  cashier: ["cash.view", "cash.release", "receipt.verify", "report.view", "chat.use"],
  platform_admin: [
    "camera.view", "platform.health", "platform.devices", "platform.tenants", "platform.audit", "platform.flags",
  ],
};

/** The permissions a role has now: the site's settings (CQ-43), else the defaults above. */
export function permissionsFor(db: MockDb, role: Role): readonly Permission[] {
  return db.settings?.role_permissions[role] ?? ROLE_PERMISSIONS[role];
}

export function isSiteWide(person: Person): boolean {
  return SITE_WIDE_ROLES.includes(person.role);
}

export function toMe(person: Person, db: MockDb): Me {
  return {
    id: person.id,
    name: person.name,
    role: person.role,
    permissions: [...permissionsFor(db, person.role)],
    section_ids: [...person.section_ids],
    tenant_id: db.tenantId,
    site_id: db.siteId,
    site_name: db.siteName,
  };
}

/** Finds a demo user by email, phone or alias (e.g. "supervisor"), ignoring case and spaces. */
export function findLoginUser(db: MockDb, identifier: string): Person | undefined {
  const needle = identifier.trim().toLowerCase().replace(/\s+/g, "");
  return db.people.find(
    (p) =>
      p.login &&
      [p.login.email, p.login.phone.replace(/\s+/g, ""), p.login.alias].some((value) => value.toLowerCase() === needle),
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Fake JWT-shaped tokens: header.payload.signature (base64url). Not signed — mocks only.       */
/* ------------------------------------------------------------------------------------------ */

interface TokenPayload {
  sub: string;
  typ: "access" | "refresh";
  iat: number;
  exp: number;
  jti: string;
}

function base64url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)));
}

let tokenCounter = 0;

export function issueToken(personId: string, typ: TokenPayload["typ"], now: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  const ttl = typ === "access" ? ACCESS_TOKEN_TTL_S : 7 * 24 * 3600;
  tokenCounter += 1;
  const payload: TokenPayload = { sub: personId, typ, iat, exp: iat + ttl, jti: `${iat}-${tokenCounter}` };
  const header = base64url(JSON.stringify({ alg: "none", typ: "JWT", kid: "mine360-mock" }));
  return `${header}.${base64url(JSON.stringify(payload))}.mock-signature`;
}

/** Returns the person id of a valid, unexpired token of the given type, or null. */
export function verifyToken(token: string, typ: TokenPayload["typ"], now: Date): string | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const payload = JSON.parse(fromBase64url(parts[1])) as Partial<TokenPayload>;
    if (payload.typ !== typ || typeof payload.sub !== "string" || typeof payload.exp !== "number") return null;
    if (payload.exp * 1000 <= now.getTime()) return null;
    return payload.sub;
  } catch {
    return null;
  }
}
