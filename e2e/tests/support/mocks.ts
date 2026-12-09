import { devices, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/** The apps on their dev ports (mock mode). */
export const APP = {
  employee: "http://localhost:5171",
  supervisor: "http://localhost:5172",
  management: "http://localhost:5173",
  admin: "http://localhost:5174",
  executive: "http://localhost:5175",
} as const;
export type AppId = keyof typeof APP;

/** Where each app's mock API keeps its database (packages/mocks/src/browser.ts). */
const STATE_KEY = "mine360-mocks-state";

type Scenario = "riverbed" | "fresh-day";
interface MockControls {
  reset: (scenario?: Scenario) => void;
  failNext: (fault: { method: string; path: string; mode: "lose-response" | "server-error" }) => void;
  stats: () => Record<string, number | string>;
}
type MockWindow = Window & { __mine360Mocks?: MockControls };

/** Today's date in Africa/Harare (UTC+2, no DST). */
export const harareToday = () => new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);
/** A Harare wall-clock time today. */
export const harareAt = (hhmm: string) => new Date(`${harareToday()}T${hhmm}:00+02:00`);

/**
 * A person on their own device: their own browser context (own cookies and storage), the Harare
 * timezone, and a fixed clock so every default time ("now") is exactly the story's time.
 */
export async function personOn(
  browser: Browser,
  app: AppId,
  at: string,
  on: "phone" | "desktop" = app === "management" || app === "admin" ? "desktop" : "phone",
): Promise<{ context: BrowserContext; page: Page }> {
  // ADD-37: Site managers use Management on their phones in the field.
  const device = on === "desktop" ? devices["Desktop Chrome"] : devices["Pixel 7"];
  const context = await browser.newContext({ ...device, timezoneId: "Africa/Harare", locale: "en-ZW", baseURL: APP[app] });
  await context.clock.setFixedTime(harareAt(at));
  const page = await context.newPage();
  await page.goto("/login");
  await page.waitForFunction(() => !!(window as MockWindow).__mine360Mocks);
  return { context, page };
}

/** Moves a person's clock (timers keep running; Date.now() returns the new time). */
export const setTime = (context: BrowserContext, hhmm: string) => context.clock.setFixedTime(harareAt(hhmm));

/** Restores a mock scenario in this app and waits for the reload. */
export async function resetMocks(page: Page, scenario: Scenario) {
  await Promise.all([
    page.waitForEvent("load"),
    page.evaluate((s) => (window as MockWindow).__mine360Mocks?.reset(s), scenario).catch(() => undefined),
  ]);
  await page.waitForFunction(() => !!(window as MockWindow).__mine360Mocks);
}

/**
 * Each app's mock API lives in its own origin, so the cross-app story hands the database from
 * one app to the next, like a shared server would hold it.
 */
export async function carryMockState(from: Page, to: Page) {
  const state = await from.evaluate((key) => localStorage.getItem(key), STATE_KEY);
  expect(state, "the source app has saved mock state").toBeTruthy();
  await to.evaluate(([key, value]) => localStorage.setItem(key, value), [STATE_KEY, state ?? ""] as const);
  await to.reload();
  await to.waitForFunction(() => !!(window as MockWindow).__mine360Mocks);
}

export async function failNext(page: Page, method: string, path: string, mode: "lose-response" | "server-error" = "lose-response") {
  await page.evaluate((fault) => (window as MockWindow).__mine360Mocks?.failNext(fault), { method, path, mode });
}

export async function mockStats(page: Page): Promise<Record<string, number | string>> {
  return page.evaluate(() => (window as MockWindow).__mine360Mocks?.stats() ?? {});
}

/** Signs in through the real login form (password "demo" — mocks only). */
export async function signIn(page: Page, alias: string) {
  if (!new URL(page.url()).pathname.startsWith("/login")) await page.goto("/login");
  await page.getByLabel("Phone or email").fill(alias);
  await page.getByLabel("Password").fill("demo");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

/**
 * Follows a link in the app's Main navigation. On phones the sidebar is a drawer behind the top
 * bar's menu button, so it is opened first; from `md` (field apps) or `lg` the sidebar is visible.
 */
export async function goTo(page: Page, label: string) {
  const menu = page.getByRole("button", { name: "Open navigation" });
  const nav = page.getByRole("navigation", { name: "Main" });
  // Wait for the shell: the menu button (phones) or the visible sidebar.
  await menu.or(nav).first().waitFor();
  if (await menu.isVisible()) await menu.click();
  await nav.getByRole("link", { name: label }).filter({ visible: true }).click();
}
