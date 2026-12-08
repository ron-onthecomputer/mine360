import { expect, test } from "@playwright/test";
import { mockStats, personOn, resetMocks, signIn } from "./support/mocks";

test("Reset demo data in the admin app restores the seed in every app", async ({ browser }) => {
  test.setTimeout(120_000);

  // The Project Manager adds a record in the management app.
  const pm = await personOn(browser, "management", "16:00");
  await resetMocks(pm.page, "riverbed");
  await signIn(pm.page, "manager");
  const seeded = Number((await mockStats(pm.page)).materialRecords);
  await pm.page.goto("/production/funnel");
  await pm.page.getByRole("button", { name: "Add record" }).click();
  const form = pm.page.getByRole("form", { name: "Add a material record" });
  await form.getByLabel("Quantity (t)").fill("5");
  await form.getByLabel("Pile it went to").selectOption("pile_hg1"); // ADD-45
  await form.getByLabel("How it was measured").fill("Demo record to be reset");
  await form.getByRole("button", { name: "Save record" }).click();
  await expect(form).toBeHidden();
  expect(Number((await mockStats(pm.page)).materialRecords)).toBe(seeded + 1);

  // The platform admin resets the demo data (same browser: the apps share it).
  const admin = await pm.context.newPage();
  await admin.goto("http://localhost:5174/login");
  await signIn(admin, "admin");
  const card = admin.getByRole("region", { name: "Demo data" });
  await card.getByRole("radio", { name: /Example day/ }).check();
  await card.getByRole("button", { name: "Reset demo data" }).click();
  await admin.getByRole("dialog").getByRole("button", { name: "Reset all three apps" }).click();
  const result = admin.getByRole("region", { name: "Demo data" }).getByRole("alert");
  await expect(result).toContainText("Demo data reset", { timeout: 60_000 });
  for (const app of ["Employee", "Management", "Admin"]) await expect(result).toContainText(`${app} reset`);

  // Management is back to the seed.
  await pm.page.reload();
  await expect.poll(async () => Number((await mockStats(pm.page)).materialRecords)).toBe(seeded);
  await pm.context.close();
});
