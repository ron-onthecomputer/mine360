import type { LucideIcon } from "lucide-react";
import type { NavItem } from "./shared";
import type { SubNavItem } from "./sub-nav";

/** One page in a sidebar group. Its address never changes, so old links keep working (ADD-84/85). */
export interface GroupPage<P = unknown> extends SubNavItem {
  permission?: P;
}

/** A sidebar entry that stands for a group of pages; the bar above the page lists them. */
export interface NavGroup<P = unknown> {
  label: string;
  icon: LucideIcon;
  pages: GroupPage<P>[];
}

function owns(page: SubNavItem, pathname: string): boolean {
  if (page.end || page.to === "/") return pathname === page.to;
  return pathname === page.to || pathname.startsWith(`${page.to}/`);
}

/**
 * The sidebar for a user: each group with a page they may open, linking to the first such page and
 * owning the paths of all of them.
 */
export function sidebarFromGroups<P>(groups: readonly NavGroup<P>[], allowed: (permission: P | undefined) => boolean): NavItem[] {
  return groups.flatMap((g) => {
    const pages = g.pages.filter((p) => allowed(p.permission));
    const first = pages[0];
    if (!first) return [];
    return [{ to: first.to, label: g.label, icon: g.icon, end: first.end, match: pages.map((p) => p.to) }];
  });
}

/** The group that owns a path (the most precise page wins), with the pages the user may open. */
export function groupForPath<P>(
  groups: readonly NavGroup<P>[],
  pathname: string,
  allowed: (permission: P | undefined) => boolean,
): { group: NavGroup<P>; pages: GroupPage<P>[] } | null {
  let best: { group: NavGroup<P>; pages: GroupPage<P>[]; score: number } | null = null;
  for (const group of groups) {
    const pages = group.pages.filter((p) => allowed(p.permission));
    for (const page of pages) {
      if (owns(page, pathname) && (!best || page.to.length > best.score)) best = { group, pages, score: page.to.length };
    }
  }
  return best ? { group: best.group, pages: best.pages } : null;
}

/** Whether a path is a pattern or below it. "/" matches only itself. */
export function pathMatches(pathname: string, pattern: string): boolean {
  if (pattern === "/") return pathname === "/";
  return pathname === pattern || pathname.startsWith(`${pattern}/`);
}

/** How precisely an entry matches the path (longest matching pattern), or -1. */
function matchScore(item: Pick<NavItem, "to" | "end" | "match">, pathname: string): number {
  const patterns = item.match ?? [item.to];
  let best = -1;
  for (const p of patterns) {
    const exact = item.match ? false : item.end;
    if (exact ? pathname === p : pathMatches(pathname, p)) best = Math.max(best, p.length);
  }
  return best;
}

/** The entry that owns the path: the most precise match, or null. */
export function activeNavItem<T extends Pick<NavItem, "to" | "end" | "match">>(items: readonly T[], pathname: string): T | null {
  let found: T | null = null;
  let score = -1;
  for (const item of items) {
    const s = matchScore(item, pathname);
    if (s > score) {
      score = s;
      found = item;
    }
  }
  return found;
}
