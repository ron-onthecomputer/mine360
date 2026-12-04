// Runs the redesign screenshot harness: `pnpm --filter @mine360/e2e capture -- <label>`.
// Screens land in e2e/screens/<label>/ (git-ignored). See scripts/capture-screens.ts.
// Extra arguments go to Playwright, e.g. `-- phase-2 -g employee` to capture one app again.
import { spawnSync } from "node:child_process";

const [label, ...extra] = process.argv.slice(2).filter((arg) => arg !== "--");
if (!label || !/^[a-z0-9][a-z0-9-]*$/.test(label)) {
  console.error('Usage: pnpm --filter @mine360/e2e capture -- <label>   (a lowercase slug, e.g. "before" or "phase-1")');
  process.exit(2);
}

// Windows runs pnpm through cmd.exe: quote arguments that hold spaces or shell characters.
const shell = process.platform === "win32";
const args = shell ? extra.map((arg) => (/[s|&<>^()]/.test(arg) ? `"${arg}"` : arg)) : extra;

const result = spawnSync("pnpm", ["exec", "playwright", "test", "-c", "playwright.capture.config.ts", "capture-screens", ...args], {
  stdio: "inherit",
  shell,
  env: { ...process.env, SCREENS_LABEL: label },
});
if (result.status === 0) console.log(`\nScreens saved to e2e/screens/${label}/`);
process.exit(result.status ?? 1);
