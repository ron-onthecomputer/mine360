import { SITE_WIDE_ROLES, type Me, type Permission } from "@mine360/schemas";

/**
 * True when the user has the permission, and — when a section is given — may use it there.
 * Site-wide roles may act in every section; others only in Me.section_ids. This only hides or
 * disables UI (INV-20): the server is the authority and its 403 is always handled.
 */
export function hasPermission(me: Me | null | undefined, permission: Permission | readonly Permission[], sectionId?: string): boolean {
  if (!me) return false;
  const needed = typeof permission === "string" ? [permission] : permission;
  if (!needed.some((p) => me.permissions.includes(p))) return false;
  if (sectionId === undefined) return true;
  return SITE_WIDE_ROLES.includes(me.role) || me.section_ids.includes(sectionId);
}

/** Keeps the items the user may see, in their original order. */
export function filterByPermission<T extends { permission?: Permission | readonly Permission[] }>(me: Me | null | undefined, items: readonly T[]): T[] {
  return items.filter((item) => item.permission === undefined || hasPermission(me, item.permission));
}
