import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { APP, type AppId, harareAt } from "./mocks";

/**
 * Every screen of the four apps, for the redesign's screenshot harness (redesign.md Phase 0) and
 * the visual regression tests. Keep this list in step with apps/<app>/src/app/routes.tsx.
 */
export interface Screen {
  /** File-name slug: "equipment-shift-work". */
  name: string;
  path: string;
  /** Pages with a live map: give tiles and the GPS simulator a moment to settle. */
  map?: boolean;
}

/** ADD-37: the Supervisor app is retired (a "moved" page), so it has no screens to capture. */
export type ScreenApp = Exclude<AppId, "supervisor">;

export const SCREENS: Record<ScreenApp, Screen[]> = {
  management: [
    { name: "overview", path: "/" },
    // ADD-37: the Site manager's shift screens (formerly the Supervisor app).
    { name: "shift-board", path: "/shift" },
    { name: "shift-attendance", path: "/shift/attendance" },
    { name: "shift-crew", path: "/shift/crew" },
    { name: "shift-checklists", path: "/shift/checklists" },
    { name: "shift-inspections", path: "/shift/inspections" },
    { name: "shift-requests", path: "/shift/requests" },
    { name: "shift-delay-notes", path: "/shift/delay-notes" },
    { name: "shift-problem-reports", path: "/shift/problem-reports" },
    { name: "shift-close", path: "/shift/close" },
    { name: "shift-plan", path: "/shift/plan" },
    { name: "deployments", path: "/deployments" },
    { name: "deployment-release", path: "/deployments/release" },
    { name: "deployment-detail", path: "/deployments/dep_ex01" },
    { name: "live-map", path: "/map", map: true },
    { name: "equipment-register", path: "/equipment/register" },
    { name: "equipment-allocations", path: "/equipment/allocations" },
    { name: "equipment-shift-work", path: "/equipment/shift-work" },
    { name: "equipment-reports", path: "/equipment/reports" },
    { name: "cameras", path: "/cameras" },
    { name: "project-control", path: "/project-control" },
    { name: "production", path: "/production" },
    { name: "cash", path: "/cash" },
    { name: "fuel-ledger", path: "/fuel/ledger" },
    { name: "fuel-machines", path: "/fuel/machines" },
    { name: "fuel-reconciliation", path: "/fuel/reconciliation" },
    { name: "fuel-requests", path: "/fuel/requests" },
    { name: "people", path: "/people" },
    { name: "reports", path: "/reports" },
    { name: "settings", path: "/settings" },
    { name: "outbox", path: "/outbox" },
    { name: "not-found", path: "/this-page-does-not-exist" },
  ],
  employee: [
    { name: "today", path: "/" },
    { name: "my-work", path: "/my-work" },
    { name: "requests", path: "/requests" },
    { name: "receipts", path: "/receipts" },
    { name: "report-problem", path: "/report-problem" },
    { name: "history", path: "/history" },
    { name: "outbox", path: "/outbox" },
    { name: "not-found", path: "/this-page-does-not-exist" },
  ],
  admin: [
    { name: "health", path: "/" },
    { name: "devices-trackers", path: "/devices/trackers" },
    { name: "devices-cameras", path: "/devices/cameras" },
    { name: "tenants", path: "/tenants" },
    { name: "audit", path: "/audit" },
    { name: "flags", path: "/flags" },
    { name: "roadmap", path: "/roadmap" },
    { name: "not-found", path: "/this-page-does-not-exist" },
  ],
};

/** The demo user who belongs in each app (password "demo", mocks only). */
export const OWNER: Record<ScreenApp, string> = {
  management: "manager",
  employee: "employee",
  admin: "admin",
};

/** A demo user who does NOT belong in each app, to reach its wrong-workspace screen. */
export const STRANGER: Record<ScreenApp, string> = {
  management: "employee",
  employee: "manager",
  admin: "manager",
};

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** Playwright viewports for the screenshots (not styling values). */
export const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
  phone: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
} as const;
export type ViewportId = keyof typeof VIEWPORTS;

/** The clock for every capture: after the seed shift's return (14:05), so the whole story is on screen. */
export const CAPTURE_TIME = "15:00";

/** Where ThemeProvider keeps the user's choice (packages/ui/src/theme/theme-context.ts). */
const THEME_STORAGE_KEY = "mine360-theme";

/** A fresh device (own storage, so its own seeded mock database) in a theme, viewport and fixed time. */
export async function openDevice(browser: Browser, theme: Theme, viewport: ViewportId): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    ...VIEWPORTS[viewport],
    deviceScaleFactor: 1,
    timezoneId: "Africa/Harare",
    locale: "en-ZW",
    colorScheme: theme,
    reducedMotion: "reduce",
  });
  await context.clock.setFixedTime(harareAt(CAPTURE_TIME));
  await context.addInitScript(
    ([key, value]) => {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // Storage blocked: the provider falls back to its default theme.
      }
    },
    [THEME_STORAGE_KEY, theme] as const,
  );
  const page = await context.newPage();
  return { context, page };
}

/** Signs in through the app's own login form. */
export async function signInTo(page: Page, app: AppId, alias: string) {
  await page.goto(`${APP[app]}/login`);
  await page.getByLabel("Phone or email").fill(alias);
  await page.getByLabel("Password").fill("demo");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

/**
 * Waits until a page has rendered its content: a level-1 heading, no loading skeletons, fonts
 * loaded, and (for map pages) a moment for tiles. Problems are soft: the screenshot is still
 * taken, and the caller records the message.
 */
export async function settle(page: Page, screen: Pick<Screen, "map">): Promise<string[]> {
  const problems: string[] = [];
  // A session refresh lost while the dev servers are busy shows the app's reconnecting screen
  // (packages/auth ProtectedRoute). That is correct app behaviour but not the page we want, so reload.
  const reconnecting = page.getByText("No connection — you will be signed in again");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const stuck = await reconnecting.waitFor({ timeout: 1_500 }).then(
      () => true,
      () => false,
    );
    if (!stuck) break;
    await page.reload();
  }
  if (await reconnecting.isVisible()) problems.push("session refresh failed (reconnecting screen)");
  try {
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
  } catch {
    problems.push("no visible h1 within 15 s");
  }
  try {
    await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0, { timeout: 10_000 });
  } catch {
    problems.push("loading skeletons still visible after 10 s");
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (screen.map) await page.waitForTimeout(3_000);
  return problems;
}

/**
 * Opens a screen. Signed in, it navigates inside the app (like a click), so each screen does not
 * reload the page and refresh the session: against a real backend (VITE_USE_MOCKS=false) many
 * parallel refreshes make the app show its reconnecting screen.
 */
export async function openScreen(page: Page, app: AppId, path: string, inApp: boolean) {
  if (!inApp) {
    await page.goto(`${APP[app]}${path}`);
    return;
  }
  await page.evaluate((to) => {
    window.history.pushState(null, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await page.waitForURL((url) => url.pathname === path);
}
