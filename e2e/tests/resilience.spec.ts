import { expect, test } from "@playwright/test";
import { failNext, goTo, harareToday, mockStats, personOn, resetMocks, signIn } from "./support/mocks";

test.describe("resilience (mock mode)", () => {
  test("a double booking is refused on the exact machine (INV-06)", async ({ browser }) => {
    const { context, page } = await personOn(browser, "management", "09:00", "phone");
    await resetMocks(page, "riverbed");
    await signIn(page, "farai");
    await page.goto("/deployments/release");
    await page.getByLabel("Excavator").selectOption("eq_ex01");
    await page.getByLabel("Operator").selectOption("usr_tinashe");
    // Required since CQ-39 (work area at release).
    await page.getByLabel("Work area").selectOption("gf_north_pit");
    await page.getByLabel("Expected output (t)").fill("300");
    // TT 01 is booked by the afternoon FL 01 release (14:45 onwards).
    await page.getByRole("checkbox", { name: /TT 01/ }).check();
    await page.getByLabel("Planned start").fill(`${harareToday()}T15:00`);
    await page.getByLabel("Planned finish").fill(`${harareToday()}T18:00`);
    await page.getByLabel("One-way distance (km)").fill("4");
    // Worked out from planned start and finish; idle stays at its 3 h default.
    await expect(page.getByRole("heading", { level: 1, name: "3", exact: true })).toBeVisible();
    await page.getByLabel("Fuel at release (L)").fill("200");
    const before = await mockStats(page);
    await page.getByRole("button", { name: "Release machine" }).click();

    await expect(page.getByRole("checkbox", { name: /TT 01/ })).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("[data-slot=field-error]").filter({ hasText: /TT 01 is in deployment dep_fl01/ })).toBeVisible();
    await expect(page.getByText("Not released")).toBeVisible();
    expect((await mockStats(page)).deployments).toBe(before.deployments);
    await context.close();
  });

  test("a save whose answer is lost is retried with the same key and stored once (INV-09)", async ({ browser }) => {
    const { context, page } = await personOn(browser, "management", "16:00");
    await resetMocks(page, "riverbed");
    await signIn(page, "manager");
    await page.goto("/production/funnel");
    await page.getByRole("button", { name: "Add record" }).click();
    const form = page.getByRole("form", { name: "Add a material record" });
    await form.getByLabel("Stage").selectOption("processed");
    await form.getByLabel("Quantity (t)").fill("12.5");
    await form.getByLabel("How it was measured").fill("Plant meter, late batch");
    const before = Number((await mockStats(page)).materialRecords);

    // The server saves the record, then the answer is lost on the way back.
    await failNext(page, "POST", "/material-records", "lose-response");
    await form.getByRole("button", { name: "Save record" }).click();
    await expect(form.getByText("Not saved")).toBeVisible();
    await form.getByRole("button", { name: "Retry saving" }).click();
    await expect(form).toBeHidden();

    const table = page.getByRole("table", { name: "Material records" });
    await expect(table.getByText("Plant meter, late batch")).toHaveCount(1);
    expect(Number((await mockStats(page)).materialRecords)).toBe(before + 1);
    await context.close();
  });

  test("a problem report saved offline is sent exactly once (INV-22)", async ({ browser }) => {
    const { context, page } = await personOn(browser, "employee", "10:00");
    await resetMocks(page, "riverbed");
    await signIn(page, "employee");
    const before = Number((await mockStats(page)).problemReports);
    await goTo(page, "Report problem");
    await expect(page.getByRole("button", { name: "Save and send report" })).toBeEnabled();

    await context.setOffline(true);
    await page.getByLabel("What is the problem?").fill("Hydraulic hose weeping on EX 01");
    await page.getByRole("button", { name: "Save and send report" }).click();
    await expect(page.getByRole("link", { name: "Outbox: Waiting to send (1)" })).toBeVisible();
    expect(Number((await mockStats(page)).problemReports)).toBe(before);

    await context.setOffline(false);
    await expect(page.getByRole("link", { name: "Outbox: nothing waiting to send" })).toBeVisible({ timeout: 15_000 });
    expect(Number((await mockStats(page)).problemReports)).toBe(before + 1);

    // Reloading, then losing and regaining the signal, must not send it a second time.
    // (Wait for the app to finish loading first: in `vite dev` its modules come from the dev server.)
    await page.reload();
    await expect(page.getByRole("link", { name: "Outbox: nothing waiting to send" })).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByText("Offline", { exact: true })).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByRole("link", { name: "Outbox: nothing waiting to send" })).toBeVisible();
    expect(Number((await mockStats(page)).problemReports)).toBe(before + 1);
    await context.close();
  });

  test("a Site manager opens every section's records (ADD-37)", async ({ browser }) => {
    const { context, page } = await personOn(browser, "management", "09:00", "phone");
    await resetMocks(page, "riverbed");
    await signIn(page, "farai");
    await page.goto("/deployments/dep_ex02"); // South pit
    await expect(page.getByRole("heading", { level: 1, name: "Deployment EX 02" })).toBeVisible();

    await page.goto("/attendance"); // the old Supervisor address opens Shift › Attendance
    await expect(page).toHaveURL(/\/shift\/attendance$/);
    const crew = page.getByRole("table", { name: "Crew attendance for this shift" });
    await expect(crew.getByRole("cell", { name: "Tinashe Dube", exact: true })).toBeVisible();
    await expect(crew.getByRole("cell", { name: "Nomsa Ndlovu", exact: true })).toBeVisible();
    await context.close();
  });
});
