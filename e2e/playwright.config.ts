import { defineConfig, devices } from "@playwright/test";

export interface AppMetadata {
  appName: string;
  density: "touch" | "compact";
}

/** The apps on their dev ports; also used by playwright.capture.config.ts. */
export const apps = [
  { name: "employee", port: 5171, appName: "Mine360 Employee", density: "touch", device: devices["Pixel 7"] },
  { name: "supervisor", port: 5172, appName: "Mine360 Supervisor", density: "touch", device: devices["Pixel 7"] },
  { name: "management", port: 5173, appName: "Mine360 Management", density: "compact", device: devices["Desktop Chrome"] },
  { name: "admin", port: 5174, appName: "Mine360 Admin", density: "compact", device: devices["Desktop Chrome"] },
  // ADD-59: the Boss's portal.
  { name: "executive", port: 5175, appName: "Mine360 Executive", density: "compact", device: devices["Desktop Chrome"] },
] as const;

/** Specs that drive several apps; each runs once, not once per app. */
const CROSS_APP = /(workspaces|story|resilience|demo|visual)\.spec\.ts/;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    trace: "on-first-retry",
    timezoneId: "Africa/Harare",
    locale: "en-ZW",
  },
  projects: [
    // ADD-37: the retired Supervisor app is only a "moved" page (checked in workspaces.spec.ts).
    ...apps.filter((app) => app.name !== "supervisor").map((app) => ({
      name: app.name,
      testIgnore: CROSS_APP,
      use: { ...app.device, baseURL: `http://localhost:${app.port}` },
      metadata: { appName: app.appName, density: app.density } satisfies AppMetadata,
    })),
    // Cross-app flows (sign-in routing, the shift story, resilience) open their own contexts on
    // the apps they need, with absolute URLs.
    { name: "cross-app", testMatch: CROSS_APP, use: { ...devices["Desktop Chrome"] } },
  ],
  // Starts each app's Vite dev server (mocks on by default) unless it is already running.
  webServer: apps.map((app) => ({
    command: `pnpm --filter @mine360/${app.name} dev`,
    url: `http://localhost:${app.port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  })),
});
