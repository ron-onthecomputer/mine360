// Checks that production builds are installable PWAs, using Chrome's own installability check
// (CDP Page.getInstallabilityErrors) after the service worker is active.
//
//   pnpm --filter @mine360/employee build && pnpm --filter @mine360/employee preview --port 4171
//   node e2e/scripts/check-pwa.mjs http://localhost:4171 http://localhost:4172
//
// Use builds with VITE_USE_MOCKS=false: in mock builds the MSW worker owns the "/" scope.
import { chromium } from "@playwright/test";

const urls = process.argv.slice(2);
if (urls.length === 0) {
  console.error("Usage: node e2e/scripts/check-pwa.mjs <url> [url…]");
  process.exit(2);
}

const browser = await chromium.launch();
let ok = true;
for (const url of urls) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "load" });
  // Wait until a service worker controls the page (registration is deferred).
  await page.waitForFunction(async () => !!(await navigator.serviceWorker?.getRegistration())?.active, undefined, { timeout: 20_000 });
  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  const { url: manifestUrl, errors: manifestErrors } = await cdp.send("Page.getAppManifest");
  const manifest = await page.evaluate(async (href) => (href ? (await fetch(href)).json() : null), manifestUrl);
  const icons = (manifest?.icons ?? []).map((i) => i.sizes).join(", ");
  const problems = [...installabilityErrors.map((e) => e.errorId), ...manifestErrors.map((e) => e.message)];
  console.log(`${url}\n  manifest: ${manifest?.name ?? "none"} · display ${manifest?.display ?? "?"} · icons ${icons || "none"}`);
  console.log(problems.length === 0 ? "  installable ✓" : `  NOT installable ✗ ${problems.join("; ")}`);
  ok &&= problems.length === 0;
  await context.close();
}
await browser.close();
process.exit(ok ? 0 : 1);
