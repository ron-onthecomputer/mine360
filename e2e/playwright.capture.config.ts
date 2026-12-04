import { defineConfig } from "@playwright/test";
import { apps } from "./playwright.config";

/**
 * Screenshot harness and accessibility scan for the redesign (redesign.md Phases 0 and 10). Not
 * part of `pnpm e2e`: run `pnpm --filter @mine360/e2e capture -- <label>` or `... a11y`.
 */
export default defineConfig({
  testDir: "./scripts",
  testMatch: ["capture-screens.ts", "a11y-scan.ts"],
  fullyParallel: true,
  // Four Vite dev servers share this machine; more workers mostly cause timeouts.
  workers: 4,
  retries: 0,
  reporter: "list",
  outputDir: "./test-results/capture",
  // Same dev servers (mocks on) as the end-to-end tests.
  webServer: apps.map((app) => ({
    command: `pnpm --filter @mine360/${app.name} dev`,
    url: `http://localhost:${app.port}`,
    reuseExistingServer: true,
    timeout: 120_000,
  })),
});
