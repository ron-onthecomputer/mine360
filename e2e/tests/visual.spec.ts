import { expect, test } from "@playwright/test";
import { APP } from "./support/mocks";
import { OWNER, THEMES, openDevice, settle, signInTo, type ScreenApp, type ViewportId } from "./support/screens";

/**
 * Visual regression tests for the key screens (redesign.md D9), light and dark.
 *
 * Run in mock mode (`VITE_USE_MOCKS=true pnpm e2e visual`) so the data is the seeded demo day; to
 * accept an intended change, re-create the baselines with `--update-snapshots` and review the diff.
 * Baselines are per platform (the file name ends in the OS), so CI needs its own set.
 */

interface KeyScreen {
  name: string;
  app: ScreenApp;
  path: string;
  viewport: ViewportId;
  /** false: capture signed out (the login page). */
  signedIn?: boolean;
  map?: boolean;
}

const KEY_SCREENS: KeyScreen[] = [
  { name: "management-overview", app: "management", path: "/", viewport: "desktop" },
  { name: "management-live-map", app: "management", path: "/map", viewport: "desktop", map: true },
  { name: "management-shift-work", app: "management", path: "/equipment/shift-work", viewport: "desktop" },
  { name: "management-cash", app: "management", path: "/cash", viewport: "desktop" },
  { name: "management-fuel-reconciliation", app: "management", path: "/fuel/reconciliation", viewport: "desktop" },
  // ADD-37: the Site manager's field screens, in Management on a phone.
  { name: "management-shift-board-phone", app: "management", path: "/shift", viewport: "phone" },
  { name: "management-release-phone", app: "management", path: "/deployments/release", viewport: "phone" },
  { name: "management-deployment-detail-phone", app: "management", path: "/deployments/dep_ex01", viewport: "phone" },
  { name: "employee-today", app: "employee", path: "/", viewport: "phone" },
  { name: "employee-report-problem", app: "employee", path: "/report-problem", viewport: "phone" },
  { name: "admin-health", app: "admin", path: "/", viewport: "desktop" },
  { name: "login", app: "management", path: "/login", viewport: "desktop", signedIn: false },
];

test.describe("visual regression (key screens)", () => {
  for (const screen of KEY_SCREENS) {
    for (const theme of THEMES) {
      test(`${screen.name} · ${theme}`, async ({ browser }) => {
        const { context, page } = await openDevice(browser, theme, screen.viewport);
        if (screen.signedIn !== false) await signInTo(page, screen.app, OWNER[screen.app]);
        await page.goto(`${APP[screen.app]}${screen.path}`);
        await settle(page, screen);
        await expect(page).toHaveScreenshot(`${screen.name}-${theme}.png`, {
          fullPage: true,
          animations: "disabled",
          // Live positions and map tiles move (Overview has a mini map too); the rest is compared.
          mask: [page.locator("canvas"), page.getByRole("list", { name: "Machines on the map" })],
          maxDiffPixelRatio: 0.01,
        });
        await context.close();
      });
    }
  }
});
