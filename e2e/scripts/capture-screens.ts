/**
 * Screenshot harness for the redesign (redesign.md Phase 0).
 *
 * Captures every screen of the four apps in light and dark, on a desktop and a phone
 * viewport, plus each app's login and wrong-workspace screens, into
 *   e2e/screens/<label>/<app>/<screen>-<theme>-<viewport>.png
 * and writes a manifest per run listing the files and any page that did not settle.
 *
 * Run it with `pnpm --filter @mine360/e2e capture -- <label>` (see scripts/capture.mjs). It uses the
 * dev servers on 5171–5174 as they run: mock data, or a real backend when an app's .env.local sets
 * VITE_USE_MOCKS=false.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type Page } from "@playwright/test";
import type { ScreenApp as AppId } from "../tests/support/screens";
import { OWNER, SCREENS, STRANGER, THEMES, VIEWPORTS, openDevice, openScreen, settle, signInTo, type Screen, type ViewportId } from "../tests/support/screens";

const LABEL = process.env.SCREENS_LABEL ?? "";
if (!/^[a-z0-9][a-z0-9-]*$/.test(LABEL)) {
  throw new Error(`SCREENS_LABEL must be a lowercase slug like "before" or "phase-1" (got "${LABEL}")`);
}
const OUT = path.resolve(import.meta.dirname, "..", "screens", LABEL);

interface Entry {
  screen: string;
  path: string;
  file: string;
  problems: string[];
}

async function shoot(page: Page, app: AppId, screen: Screen, suffix: string, entries: Entry[], inApp = false) {
  await openScreen(page, app, screen.path, inApp);
  const problems = await settle(page, screen);
  const file = path.join(OUT, app, `${screen.name}-${suffix}.png`);
  await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
  entries.push({ screen: screen.name, path: screen.path, file: path.relative(OUT, file).replaceAll("\\", "/"), problems });
}

const APPS = Object.keys(SCREENS) as AppId[];
const VIEWPORT_IDS = Object.keys(VIEWPORTS) as ViewportId[];

for (const app of APPS) {
  for (const theme of THEMES) {
    for (const viewport of VIEWPORT_IDS) {
      const suffix = `${theme}-${viewport}`;

      test(`${app} · ${suffix}`, async ({ browser }) => {
        test.setTimeout(6 * 60_000);
        mkdirSync(path.join(OUT, app), { recursive: true });
        const entries: Entry[] = [];

        // Wrong-workspace screen: someone from another app signs in here.
        {
          const { context, page } = await openDevice(browser, theme, viewport);
          await signInTo(page, app, STRANGER[app]);
          await shoot(page, app, { name: "wrong-workspace", path: "/" }, suffix, entries);
          await context.close();
        }

        const { context, page } = await openDevice(browser, theme, viewport);
        await shoot(page, app, { name: "login", path: "/login" }, suffix, entries);
        await signInTo(page, app, OWNER[app]);
        for (const screen of SCREENS[app]) await shoot(page, app, screen, suffix, entries, true);
        await context.close();

        writeFileSync(path.join(OUT, app, `_manifest-${suffix}.json`), `${JSON.stringify({ app, theme, viewport, entries }, null, 2)}\n`);
        const unsettled = entries.filter((entry) => entry.problems.length > 0);
        if (unsettled.length > 0) {
          test.info().annotations.push({
            type: "unsettled",
            description: unsettled.map((entry) => `${entry.screen}: ${entry.problems.join("; ")}`).join(" | "),
          });
        }
      });
    }
  }
}
