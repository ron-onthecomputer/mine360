/**
 * Accessibility scan for the redesign (redesign.md Phase 10): axe-core on every screen of the four
 * apps, in light and dark, against WCAG 2.2 A/AA. Management and Admin are scanned on a desktop
 * viewport, the field apps on a phone. Serious and critical violations fail the run; every
 * violation is written to e2e/screens/a11y/<app>-<theme>.json.
 *
 * Run it with `pnpm --filter @mine360/e2e a11y`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { AppId } from "../tests/support/mocks";
import { OWNER, SCREENS, THEMES, openDevice, openScreen, settle, signInTo, type ViewportId } from "../tests/support/screens";

const OUT = path.resolve(import.meta.dirname, "..", "screens", "a11y");
const VIEWPORT: Record<AppId, ViewportId> = { management: "desktop", admin: "desktop", supervisor: "phone", employee: "phone" };
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

interface Finding {
  screen: string;
  rule: string;
  impact: string | null | undefined;
  help: string;
  targets: string[];
}

for (const app of Object.keys(SCREENS) as AppId[]) {
  for (const theme of THEMES) {
    test(`a11y · ${app} · ${theme}`, async ({ browser }) => {
      test.setTimeout(6 * 60_000);
      const findings: Finding[] = [];
      const { context, page } = await openDevice(browser, theme, VIEWPORT[app]);

      const scan = async (screen: string) => {
        // The map canvas is drawn by WebGL: axe cannot read it, and its contents are mirrored in the
        // machine list, legend and panel, which are scanned.
        const result = await new AxeBuilder({ page }).withTags(TAGS).exclude(".maplibregl-canvas").analyze();
        for (const v of result.violations) {
          findings.push({ screen, rule: v.id, impact: v.impact, help: v.help, targets: v.nodes.slice(0, 5).map((n) => n.target.join(" ")) });
        }
      };

      await openScreen(page, app, "/login", false);
      await settle(page, {});
      await scan("login");
      await signInTo(page, app, OWNER[app]);
      for (const screen of SCREENS[app]) {
        await openScreen(page, app, screen.path, true);
        await settle(page, screen);
        await scan(screen.name);
      }
      await context.close();

      mkdirSync(OUT, { recursive: true });
      writeFileSync(path.join(OUT, `${app}-${theme}.json`), `${JSON.stringify(findings, null, 2)}\n`);
      const blocking = findings.filter((f) => f.impact === "serious" || f.impact === "critical");
      expect(blocking, blocking.map((f) => `${f.screen}: ${f.rule} (${f.impact}) ${f.help} → ${f.targets.join(" | ")}`).join("\n")).toEqual([]);
    });
  }
}
