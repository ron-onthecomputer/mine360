import { expect, test } from "@playwright/test";
import type { AppMetadata } from "../playwright.config";

test.describe("app shell", () => {
  test("sends a signed-out visitor to sign-in, with the shared theme", async ({ page }, testInfo) => {
    const { appName, density } = testInfo.project.metadata as AppMetadata;
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1, name: appName })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-density", density);
    await expect(page.locator("body")).toHaveCSS("font-family", /Google Sans/);
  });

  test("field apps keep touch targets at 44px or more", async ({ page }, testInfo) => {
    const { density } = testInfo.project.metadata as AppMetadata;
    test.skip(density !== "touch", "Only the field apps use touch density");
    await page.goto("/");

    const box = await page.getByRole("button", { name: /change theme/i }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  });

  test("dark theme choice survives a reload", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /change theme/i }).click();
    await page.getByRole("menuitemradio", { name: /dark/i }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);

    await page.reload();
    await expect(page.locator("html")).toHaveClass(/dark/);
  });
});
