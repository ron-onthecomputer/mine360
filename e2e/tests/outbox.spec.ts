import { expect, test } from "@playwright/test";
import { goTo } from "./support/mocks";

/**
 * The offline outbox in a real browser (real IndexedDB): a problem report written with no
 * connection waits on the phone, then sends by itself when the connection returns (INV-22).
 */
test.describe("offline outbox", () => {
  test("a report saved offline is sent once the phone is back online", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "employee", "The employee app hosts Report problem");

    await page.goto("/login");
    await page.getByLabel("Phone or email").fill("employee");
    await page.getByLabel("Password").fill("demo");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));

    await goTo(page, "Report problem");
    const save = page.getByRole("button", { name: "Save and send report" });
    await expect(save).toBeEnabled();

    await context.setOffline(true);
    await expect(page.getByText("Offline", { exact: true })).toBeVisible();
    await page.getByLabel("What is the problem?").fill("Left track loose on EX 01");
    await save.click();
    await expect(page.getByRole("link", { name: "Outbox: Waiting to send (1)" })).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByRole("link", { name: "Outbox: nothing waiting to send" })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("link", { name: "Outbox: nothing waiting to send" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Outbox" })).toBeVisible();
    const saved = page.getByRole("region", { name: "Saved on this phone" });
    await expect(saved.getByText("Left track loose on EX 01")).toBeVisible();
    await expect(saved.getByText("Sent ✓")).toBeVisible();
  });
});
