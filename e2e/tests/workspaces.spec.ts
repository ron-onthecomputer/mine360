import { expect, test, type Page } from "@playwright/test";

/** The apps on their dev ports (mock mode). */
const APP = {
  employee: "http://localhost:5171",
  supervisor: "http://localhost:5172",
  management: "http://localhost:5173",
  admin: "http://localhost:5174",
  executive: "http://localhost:5175",
} as const;
type AppId = keyof typeof APP;

async function signIn(page: Page, app: AppId, alias: string) {
  await page.goto(`${APP[app]}/login`);
  await page.getByLabel("Phone or email").fill(alias);
  await page.getByLabel("Password").fill("demo");
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** [demo user, the app they belong to, the first page they land on]. */
const ROLES: [string, AppId, string][] = [
  // ADD-59: the Boss works in the Executive portal.
  ["boss", "executive", "Summary"],
  // ADD-37: Site managers, the Fuel Controller and the cashier all work in Management.
  ["manager", "management", "Overview"],
  ["farai", "management", "Overview"],
  ["storekeeper", "management", "Fuel"],
  ["cashier", "management", "Cash"],
  ["employee", "employee", "Today"],
  ["admin", "admin", "Health"],
];

test.describe("each role lands in the right app", () => {
  for (const [alias, app, landing] of ROLES) {
    test(`${alias} → ${app}`, async ({ page }) => {
      // Start in an app that is not theirs, then follow the wrong-workspace link.
      const start: AppId = app === "management" ? "employee" : "management";
      await signIn(page, start, alias);
      await expect(page.getByRole("heading", { level: 1, name: new RegExp(`^This is the ${start} app$`, "i") })).toBeVisible();
      await page.getByRole("link", { name: /Open Mine360/ }).click();

      // Each app has its own session (one refresh cookie per app), so the user signs in there.
      await expect(page).toHaveURL(new RegExp(`^${APP[app]}/`));
      await page.getByLabel("Phone or email").fill(alias);
      await page.getByLabel("Password").fill("demo");
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByRole("heading", { level: 1, name: landing })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
    });
  }
});

test("an employee signing in to the management app sees the wrong-workspace screen", async ({ page }) => {
  await signIn(page, "management", "employee");
  await expect(page.getByRole("heading", { level: 1, name: "This is the Management app" })).toBeVisible();
  await expect(page.getByText("Tinashe Dube")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Mine360 Employee" })).toHaveAttribute("href", APP.employee);
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
});

test.describe("management sidebar (claude.md §6)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, "management", "manager");
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  });

  test("Overview is first, Equipment appears once and Cameras is separate", async ({ page }) => {
    const links = page.getByRole("complementary", { name: "Management navigation" }).getByRole("link");
    await expect(links).toHaveText([
      "Overview",
      "Shift",
      "Deployments",
      "Live Map",
      "Equipment",
      "Cameras",
      "Project control",
      "Production plan",
      "Cash",
      "Fuel",
      "People",
      "Reports",
      "Site chat",
      "Settings",
    ]);
    await expect(links.first()).toHaveText("Overview");
    await expect(links.filter({ hasText: /^Equipment$/ })).toHaveCount(1);
    await expect(links.filter({ hasText: /^Cameras$/ })).toHaveCount(1);
  });

  test("Equipment has its own tabs; Cameras is its own page", async ({ page }) => {
    const sidebar = page.getByRole("complementary", { name: "Management navigation" });
    await sidebar.getByRole("link", { name: "Equipment" }).click();
    await expect(page).toHaveURL(/\/equipment\/register$/);
    await expect(page.getByRole("navigation", { name: "Equipment sections" }).getByRole("link")).toHaveText([
      "Register",
      "Allocations",
      "Shift work",
      "Reports",
    ]);
    await sidebar.getByRole("link", { name: "Cameras" }).click();
    await expect(page).toHaveURL(/\/cameras$/);
    await expect(page.getByRole("heading", { level: 1, name: "Cameras" })).toBeVisible();
  });
});

test("the retired Supervisor app sends people to the same page in Management (ADD-37)", async ({ page }) => {
  await page.goto(`${APP.supervisor}/more/requests`);
  await expect(page.getByRole("heading", { level: 1, name: "The Supervisor app has moved" })).toBeVisible();
  await page.getByRole("link", { name: "Open Mine360 Management" }).click();
  await expect(page).toHaveURL(`${APP.management}/more/requests`);
  await page.getByLabel("Phone or email").fill("farai");
  await page.getByLabel("Password").fill("demo");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/shift\/requests$/);
  await expect(page.getByRole("heading", { level: 1, name: "Requests" })).toBeVisible();
});
