import { expect, test, type Page } from "@playwright/test";
import { carryMockState, harareToday, personOn, resetMocks, setTime, signIn } from "./support/mocks";

/**
 * The client's example shift across the apps (mock mode, "fresh-day" scenario):
 * Farai plans the day shift and Tatenda sets the target (ADD-15) → Farai clocks Tinashe in (ADD-40), inspects EX 01,
 * enters the geologist's grading (ADD-43)
 * (ADD-07) and releases it at 07:00 → the simulated gate camera
 * sees it leave at 07:18 (18-minute gap on Overview) → work 08:15, pause, finish 13:15 with 520 t
 * measured → return 14:05 → Tatenda sees 576 t expected / 552 t camera estimate / 520 t measured.
 */
test("the client's shift story, from plan to side-by-side output", async ({ browser }) => {
  test.setTimeout(240_000);

  // 05:30 — Farai (Site manager, on his phone) plans today's day shift (ADD-15, ADD-37).
  const farai = await personOn(browser, "management", "05:30", "phone");
  await resetMocks(farai.page, "fresh-day");
  await signIn(farai.page, "farai");
  await farai.page.goto("/shift/plan");
  const plan = farai.page.getByRole("form", { name: "Plan a shift" });
  await expect(plan.getByLabel(/^Date/)).toHaveValue(harareToday());
  // ADD-37: a Site manager has every section, so they tick the one this shift covers.
  await plan.getByRole("checkbox", { name: "North pit" }).check();
  await plan.getByRole("button", { name: "Plan shift" }).click();
  await expect(farai.page.getByRole("list", { name: "Planned shifts" })).toContainText("Day shift");

  // 06:30 — Tatenda (Site manager, at the office) sets the target (ADD-17).
  const tatenda = await personOn(browser, "management", "06:30");
  await carryMockState(farai.page, tatenda.page);
  await signIn(tatenda.page, "manager");
  await tatenda.page.getByRole("link", { name: "Project control" }).click();
  const planned = tatenda.page.getByRole("table", { name: "Planned shifts" }).getByRole("row").nth(1);
  await planned.getByRole("button", { name: "Set targets" }).click();
  const targets = tatenda.page.getByRole("form", { name: /^Targets for/ });
  await targets.getByLabel("Whole shift (t)").fill("1100");
  await targets.getByRole("button", { name: "Save targets" }).click();
  await expect(planned).toContainText(/1.?100\st/);

  // 06:50 — Farai clocks Tinashe in and inspects EX 01 on his phone.
  await setTime(farai.context, "06:50");
  await carryMockState(tatenda.page, farai.page);
  await farai.page.goto("/shift");
  await farai.page.getByRole("link", { name: /Attend/ }).first().click();
  // ADD-40: the Site manager clocks Tinashe in (Manual, by Farai). 06:50 is after the 06:00 start
  // plus the 10-minute grace (ADD-16), so the server marks him late with the reason.
  await farai.page.getByRole("button", { name: "Clock in Tinashe Dube" }).click();
  const clockIn = farai.page.getByRole("dialog", { name: "Clock in: Tinashe Dube" });
  await clockIn.getByRole("button", { name: "Clock in" }).click();
  await expect(clockIn).toBeHidden();
  const tinasheRow = farai.page.getByRole("row").filter({ hasText: "Tinashe Dube" });
  await expect(tinasheRow).toContainText("Manual · by Farai Ncube");
  await expect(tinasheRow).toContainText("LateClocked in 50 min after the 06:00 start");
  await farai.page.goto("/shift/inspections");
  // ADD-07: every machine released needs a passed pre-start inspection today, the tippers too.
  const inspection = farai.page.getByRole("form", { name: "Pre-start inspection" });
  for (const [id, code] of [["eq_ex01", "EX 01"], ["eq_tt01", "TT 01"], ["eq_tt02", "TT 02"]] as const) {
    await inspection.getByLabel("Machine").selectOption(id);
    for (const ok of await inspection.getByRole("radio", { name: "OK" }).all()) await ok.check();
    await inspection.getByRole("button", { name: "Save inspection" }).click();
    await expect(farai.page.getByRole("list", { name: "Pre-start inspections today" })).toContainText(code);
  }

  // ADD-43: the geologist graded North pit; Farai enters it before releasing there.
  await farai.page.goto("/production");
  await farai.page.getByRole("button", { name: "Enter a grading" }).click();
  const grading = farai.page.getByRole("form", { name: "Enter an ore grading" });
  await grading.getByLabel("Work area").selectOption("gf_north_pit");
  await grading.getByLabel("Grade", { exact: true }).selectOption("high");
  await grading.getByLabel("Geologist").fill("Dr Rudo Chari");
  await grading.getByLabel("Expected gold (g/t)").fill("0.08");
  await grading.getByLabel("Sand (%)").fill("62");
  await grading.getByRole("button", { name: "Save grading" }).click();
  const graded = farai.page.getByRole("table", { name: /Ore grading for/ }).getByRole("row").filter({ hasText: "North pit (block B)" });
  await expect(graded).toContainText("High grade");

  // 07:00 — Farai releases EX 01.
  await setTime(farai.context, "07:00");
  await farai.page.goto("/deployments/release");
  await farai.page.getByLabel("Excavator").selectOption("eq_ex01");
  await expect(farai.page.getByLabel("Operator").locator("option", { hasText: "Tinashe Dube" })).toHaveCount(1);
  await farai.page.getByLabel("Operator").selectOption("usr_tinashe");
  // Required since CQ-39 (work area at release).
  await farai.page.getByLabel("Work area").selectOption("gf_north_pit");
  await farai.page.getByLabel("Expected output (t)").fill("576");
  await farai.page.getByRole("checkbox", { name: /TT 01/ }).check();
  await farai.page.getByRole("checkbox", { name: /TT 02/ }).check();
  await farai.page.getByLabel("One-way distance (km)").fill("4");
  // Working time = planned finish − start (4 h, as in the client's example); idle 1 h on the slider.
  const start = await farai.page.getByLabel("Planned start").inputValue();
  const [day, clock] = start.split("T") as [string, string];
  const finishHour = String(Number(clock.slice(0, 2)) + 4).padStart(2, "0");
  await farai.page.getByLabel("Planned finish").fill(`${day}T${finishHour}${clock.slice(2)}`);
  await expect(farai.page.getByRole("heading", { level: 1, name: "4", exact: true })).toBeVisible();
  const idle = farai.page.getByRole("slider", { name: "Planned idle time (h)" });
  await idle.focus();
  await idle.press("Home");
  for (let i = 0; i < 4; i += 1) await idle.press("ArrowRight");
  await expect(idle).toHaveAttribute("aria-valuenow", "1");
  await farai.page.getByLabel("Fuel at release (L)").fill("240");
  await farai.page.getByRole("button", { name: "Release machine" }).click();
  await expect(farai.page.getByRole("heading", { level: 1, name: "Deployment EX 01" })).toBeVisible();
  const deploymentUrl = farai.page.url();

  // 07:25 — the simulated gate camera saw EX 01 leave at 07:18; Overview shows the 18-minute gap.
  await setTime(tatenda.context, "07:25");
  await carryMockState(farai.page, tatenda.page);
  await tatenda.page.goto("/");
  const today = tatenda.page.getByRole("region", { name: "Today's deployments" });
  const ex01 = today.getByRole("row").filter({ hasText: "EX 01" });
  await expect(ex01).toContainText("Released 07:00 → departed 07:18 · gap 18 min");
  await expect(ex01.getByText("Camera", { exact: true })).toBeVisible();

  // Back on Farai's phone: the camera departure is on the timeline; work starts at 08:15.
  await setTime(farai.context, "08:15");
  await carryMockState(tatenda.page, farai.page);
  await farai.page.goto(deploymentUrl);
  await action(farai.page, "Start work");

  // 10:30 — pause with a reason and the engine answer (INV-12); resume 10:45.
  await setTime(farai.context, "10:30");
  await farai.page.getByRole("region", { name: "Next actions" }).getByRole("button", { name: "Pause" }).click();
  const pause = farai.page.getByRole("dialog");
  await pause.getByLabel("Reason for the pause").fill("Waiting for trucks at the wash plant");
  await pause.getByRole("radio", { name: "No, switched off" }).check();
  await pause.getByRole("button", { name: "Record pause" }).click();
  await expect(pause).toBeHidden();
  await setTime(farai.context, "10:45");
  await action(farai.page, "Resume");

  // 13:15 — finish with 520 t measured on the weighbridge.
  await setTime(farai.context, "13:15");
  await farai.page.getByRole("region", { name: "Next actions" }).getByRole("button", { name: "Finish" }).click();
  const finish = farai.page.getByRole("dialog");
  await finish.getByLabel("Measured quantity").fill("520");
  await finish.getByLabel("Unit").selectOption("t");
  await finish.getByLabel("How it was measured").fill("Weighbridge tickets (TT 01, TT 02)");
  await finish.getByRole("button", { name: "Record finish" }).click();
  await expect(finish).toBeHidden();

  // 14:05 — return to base.
  await setTime(farai.context, "14:05");
  await action(farai.page, "Return");
  const timeline = farai.page.getByRole("list", { name: "Timeline" });
  await expect(timeline).toContainText("Returned");
  await expect(timeline.getByText("Camera", { exact: true })).toBeVisible();

  // 14:10 — Tatenda sees expected, camera estimate and measured side by side, never merged.
  await setTime(tatenda.context, "14:10");
  await carryMockState(farai.page, tatenda.page);
  await tatenda.page.goto("/equipment/shift-work");
  const work = tatenda.page.getByRole("table", { name: /^Shift work on/ });
  const row = work.getByRole("row").filter({ hasText: "EX 01" });
  await expect(row).toBeVisible();
  const cell = async (header: string) => {
    const headers = await work.getByRole("columnheader").allTextContents();
    const index = headers.findIndex((h) => h.startsWith(header));
    expect(index, `column "${header}"`).toBeGreaterThanOrEqual(0);
    return row.getByRole("cell").nth(index);
  };
  await expect(await cell("Output expected (t)")).toContainText(/576\st/);
  await expect(await cell("Camera estimate (t)")).toContainText(/552\st/);
  await expect(await cell("Measured (t)")).toContainText(/520\st/);
  await expect(await cell("Camera estimate (t)")).toContainText("Camera est.");
  await expect(await cell("Measured (t)")).toContainText("Measured");

  await tatenda.context.close();
  await farai.context.close();
});

/** Clicks a next action and records it with its default time (the person's clock). */
async function action(page: Page, name: string) {
  await page.getByRole("region", { name: "Next actions" }).getByRole("button", { name }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Record/ }).click();
  await expect(dialog).toBeHidden();
}
