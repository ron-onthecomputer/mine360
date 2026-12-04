import { expect, test } from "@playwright/test";

/**
 * Live Map in a real browser (WebGL): the MapLibre canvas starts, the simulated GPS feed arrives,
 * and choosing a machine opens its panel. Tile and glyph requests are answered locally so the
 * test does not depend on OpenStreetMap.
 */
test.describe("live map", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!["management", "supervisor"].includes(testInfo.project.name), "Only the management and supervisor apps have a map");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    await page.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: png }));
    await page.route("https://demotiles.maplibre.org/**", (route) => route.fulfill({ status: 404, body: "" }));
  });

  test("draws the map, lists live machines and opens a machine's details", async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error" && /\[map\]|Worker failed|WebGL/.test(message.text())) errors.push(message.text());
    });

    const supervisor = testInfo.project.name === "supervisor";
    await page.goto("/login");
    await page.getByLabel("Phone or email").fill(supervisor ? "supervisor" : "pm");
    await page.getByLabel("Password").fill("demo");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
    await page.goto("/map");

    await expect(page.locator(".maplibregl-canvas")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Live", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Simulated GPS – demo data")).toBeVisible();

    const list = page.getByRole("list", { name: "Machines on the map" });
    await expect(list.getByRole("button")).toHaveCount(supervisor ? 4 : 6);

    await list.getByRole("button", { name: /FL 01/ }).click();
    const panel = page.getByRole("region", { name: "FL 01" });
    await expect(panel.getByText("Expected").first()).toBeVisible();
    await expect(panel.getByRole("link", { name: /Open deployment/ })).toBeVisible();
    await expect(page).toHaveURL(/vehicle=eq_fl01/);

    // The page keeps rendering for a while without losing the map's WebGL context.
    await page.waitForTimeout(3000);
    await expect(page.locator(".maplibregl-canvas")).toBeVisible();
    expect(errors).toEqual([]);
  });
});
