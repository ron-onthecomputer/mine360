import { releaseDeployment } from "@mine360/api-client";
import { harareLocalToIso, harareNowLocal, harareToday, isoToHarareLocal } from "@mine360/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { PRESTART_ITEMS } from "@mine360/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mockApi, server } from "../../test/setup";
import { MOCK_API, renderApp, signIn } from "../../test/utils";

afterEach(() => server.resetHandlers());

// ADD-07 gates support machines too: TT 02's tyre was changed and it passed a new check.
beforeEach(() => {
  mockApi.runtime.db().inspections.push({
    id: "ins_tt02_fixed", equipment: { id: "eq_tt02", code: "TT 02" }, section_id: "sec_north", inspected_by_name: "Farai Ncube",
    inspected_at: new Date().toISOString(), items: PRESTART_ITEMS.map((i) => ({ key: i.key, ok: true, note: null })), result: "pass", defects_note: null,
  });
});

const shiftId = () => `shf_${harareToday().replace(/-/g, "_")}`;

async function fillRelease(user: UserEvent, opts: { support: string[]; fuel?: string }) {
  await user.selectOptions(await screen.findByLabelText("Excavator"), "eq_ex01");
  const operator = screen.getByLabelText("Operator");
  await waitFor(() => expect(within(operator).getByRole("option", { name: /Tinashe Dube/ })).toBeInTheDocument());
  await user.selectOptions(operator, "usr_tinashe");
  for (const code of opts.support) await user.click(screen.getByRole("checkbox", { name: new RegExp(code) }));
  await user.type(screen.getByLabelText("One-way distance (km)"), "4");
  // Working time is planned finish − start (never typed): finish 4 h after the start gives 4 h.
  const start = (screen.getByLabelText("Planned start") as HTMLInputElement).value;
  const finish = isoToHarareLocal(new Date(Date.parse(harareLocalToIso(start)) + 4 * 3_600_000).toISOString());
  fireEvent.change(screen.getByLabelText("Planned finish"), { target: { value: finish } });
  // The planned working time is shown as a heading (the user's choice), worked out from start and finish.
  expect(screen.getByRole("heading", { level: 1, name: "4" })).toBeInTheDocument();
  // Idle time is a 0–4 h slider at 3 h by default: Home (0 h), then four quarter-hour steps to 1 h.
  const idle = screen.getByRole("slider", { name: "Planned idle time (h)" });
  expect(idle).toHaveAttribute("aria-valuenow", "3");
  expect(idle).toHaveAttribute("aria-valuemax", "4");
  idle.focus();
  await user.keyboard("{Home}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}");
  expect(idle).toHaveAttribute("aria-valuenow", "1");
  await user.type(screen.getByLabelText("Fuel at release (L)"), opts.fuel ?? "240");
  const area = screen.getByLabelText("Work area");
  // ADD-43: each work area says whether the geologist graded it for the day.
  await waitFor(() => expect(within(area).getByRole("option", { name: "North pit (block B) — High grade, 0.08 g/t" })).toBeInTheDocument());
  await user.selectOptions(area, "gf_north_pit");
  await user.type(screen.getByLabelText("Expected output (t)"), "560");
}

/** Releases EX 01 through the API (as the signed-in user) and opens its detail page. */
async function releaseAndOpen() {
  const router = renderApp("/deployments");
  const user = await signIn("farai");
  await screen.findByRole("heading", { level: 1, name: "Deployments" });
  const now = harareNowLocal();
  const created = await releaseDeployment({
    shift_id: shiftId(),
    section_id: "sec_north",
    primary_equipment_id: "eq_ex01",
    operator_id: "usr_tinashe",
    support_equipment_ids: ["eq_tt02"],
    planned_start_at: harareLocalToIso(now),
    planned_finish_at: new Date(Date.parse(harareLocalToIso(now)) + 6 * 3_600_000).toISOString(),
    one_way_distance_km: 4,
    planned_working_h: 4,
    planned_idle_h: 1,
    fuel_at_release_l: 240,
    fuel_check_method: "Dipstick",
    departure_alert_after_min: 15,
    low_fuel_warning_margin_l: 10,
    work_area_id: "gf_north_pit", // ADD-43: graded this morning
  });
  await router.navigate(`/deployments/${created.id}`);
  await screen.findByRole("heading", { level: 1, name: "Deployment EX 01" });
  return { user, id: created.id };
}

const actions = () => screen.getByRole("region", { name: "Next actions" });
const actionNames = () => within(actions()).getAllByRole("button").map((b) => b.textContent);

async function doAction(user: UserEvent, name: string, fill?: (dialog: HTMLElement) => Promise<void>) {
  await user.click(within(actions()).getByRole("button", { name }));
  const dialog = await screen.findByRole("dialog");
  if (fill) await fill(dialog);
  await user.click(within(dialog).getByRole("button", { name: /^Record|^Cancel release$/ }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
}

describe("Release form", () => {
  it("shows a labelled Preview with EX 01's figures, then releases and opens the deployment", { timeout: 15_000 }, async () => {
    renderApp("/deployments/release");
    const user = await signIn("farai");
    await fillRelease(user, { support: ["TT 02"] });

    const preview = screen.getByRole("complementary", { name: "Preview" });
    expect(within(preview).getByText("Not saved")).toBeInTheDocument();
    expect(within(preview).getByText("101 L")).toBeInTheDocument();
    expect(within(preview).getByText("139 L")).toBeInTheDocument();
    expect(within(preview).getByText("48 L")).toBeInTheDocument();
    expect(within(preview).getByText("576 t")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Release machine" }));
    // Release, then navigate to the lazily loaded detail page.
    expect(await screen.findByRole("heading", { level: 1, name: "Deployment EX 01" }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText("Released", { selector: "[data-slot=badge] span" })).toBeInTheDocument();
    const created = mockApi.runtime.db().deployments.find((d) => d.primary_equipment.id === "eq_ex01" && d.status === "released");
    expect(created).toMatchObject({ planned_working_h: 4, planned_idle_h: 1, fuel_at_release_l: 240, operator: { name: "Tinashe Dube" }, support_equipment: [{ code: "TT 02" }] });
  });

  it("checks the tank and asks why there is no loader or truck", async () => {
    renderApp("/deployments/release");
    const user = await signIn("farai");
    await fillRelease(user, { support: [], fuel: "320" });
    await user.click(screen.getByRole("button", { name: "Release machine" }));
    expect(await screen.findByText("More than the 300 L tank")).toBeInTheDocument();
    expect(screen.getByText("No loader or truck chosen: explain why")).toBeInTheDocument();
    expect(screen.getByLabelText("Fuel at release (L)")).toHaveAttribute("aria-invalid", "true");
  });

  it("shows BOOKING_CONFLICT on the exact machine (INV-06)", async () => {
    renderApp("/deployments/release");
    const user = await signIn("farai");
    await fillRelease(user, { support: ["TT 01"] }); // TT 01 is booked by the FL 01 release
    // Plan over FL 01's booking (14:45 onwards) whatever the time of day the test runs.
    const day = harareNowLocal().slice(0, 10);
    for (const [label, time] of [["Planned start", "15:00"], ["Planned finish", "18:00"]] as const) {
      const input = screen.getByLabelText(label);
      await user.clear(input);
      await user.type(input, `${day}T${time}`);
    }
    await user.click(screen.getByRole("button", { name: "Release machine" }));
    const tt01 = screen.getByRole("checkbox", { name: /TT 01/ });
    await waitFor(() => expect(tt01).toHaveAttribute("aria-invalid", "true"));
    expect(screen.getByText(/TT 01 is in deployment dep_fl01/, { selector: "[data-slot=field-error]" })).toBeInTheDocument();
    expect(screen.getByText("Not released")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /TT 02/ })).not.toHaveAttribute("aria-invalid");
  });
});

describe("Ore grading before release (ADD-43)", () => {
  it("shows the server's ORE_GRADE_REQUIRED on the work area field", async () => {
    renderApp("/deployments/release");
    const user = await signIn("farai");
    await fillRelease(user, { support: ["TT 02"] });
    expect(screen.getByText("Graded high grade: 0.08 g/t (Dr Rudo Chari).")).toBeInTheDocument();
    // The grading is withdrawn after the form was filled: the server is the authority.
    const db = mockApi.runtime.db();
    db.oreGradings = db.oreGradings.filter((g) => g.work_area.id !== "gf_north_pit");
    await user.click(screen.getByRole("button", { name: "Release machine" }));
    const area = screen.getByLabelText("Work area");
    await waitFor(() => expect(area).toHaveAttribute("aria-invalid", "true"));
    expect(screen.getByText(/North pit \(block B\) has no ore grading for .*: enter the geologist's grading first/, { selector: "[data-slot=field-error]" })).toBeInTheDocument();
    expect(screen.getByText("Not released")).toBeInTheDocument();
  });
});

describe("Excavator task plan (ADD-48)", () => {
  it("shows a returned machine's tasks read-only", async () => {
    renderApp("/deployments/dep_ex01");
    await signIn("farai");
    const card = (await screen.findByRole("heading", { name: "Task plan" })).closest("section") as HTMLElement;
    const list = await within(card).findByRole("list", { name: "Tasks for EX 01" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "08:15–09:00Scraping / stripping",
      "09:00–12:30Loading tippers",
      "12:30–13:15Stockpiling",
    ]);
    expect(within(card).queryByRole("button", { name: /tasks/ })).not.toBeInTheDocument();
  });

  it("lets a Site manager plan tasks inside the planned hours, and names an Other task", async () => {
    renderApp("/deployments/dep_fl01");
    const user = await signIn("farai");
    const card = (await screen.findByRole("heading", { name: "Task plan" })).closest("section") as HTMLElement;
    await user.click(await within(card).findByRole("button", { name: "Plan tasks" }));
    const form = within(card).getByRole("form", { name: "Task plan for FL 01" });
    await user.click(within(form).getByRole("button", { name: "Add a task" }));
    const from = within(form).getByLabelText("From") as HTMLInputElement;
    const day = from.value.slice(0, 10);
    fireEvent.change(from, { target: { value: `${day}T14:00` } });
    await user.selectOptions(within(form).getByLabelText("Task"), "other");
    await user.click(within(form).getByRole("button", { name: "Save task plan" }));
    expect(await within(form).findByText("Before the planned start")).toBeInTheDocument();
    expect(within(form).getByText("Say what the task is")).toBeInTheDocument();

    fireEvent.change(from, { target: { value: `${day}T14:45` } });
    await user.type(within(form).getByLabelText("What is the task?"), "Load the wash plant hopper");
    await user.click(within(form).getByRole("button", { name: "Save task plan" }));
    await waitFor(() => expect(mockApi.runtime.db().taskPlans.dep_fl01?.tasks).toEqual([expect.objectContaining({ kind: "other", other_text: "Load the wash plant hopper" })]));
    expect(await within(card).findByRole("list", { name: "Tasks for FL 01" })).toHaveTextContent("Load the wash plant hopper");
  });
});

describe("Deployment detail", () => {
  it("shows the timeline with every departure source and the gap, estimates side by side, and the snapshot", async () => {
    renderApp("/deployments/dep_ex01");
    await signIn("farai");
    expect(await screen.findByText("Released 07:00 · Departed 07:18 (Camera) · gap 18 min")).toBeInTheDocument();
    expect(screen.getByText("Also recorded: 07:20 (Manual · by Farai Ncube)")).toBeInTheDocument();
    const timeline = screen.getByRole("list", { name: "Timeline" });
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(8);
    expect(within(timeline).getByText("Engine switched off")).toBeInTheDocument();
    expect(within(timeline).getByText(/Measured 520 t · Weighbridge tickets/)).toBeInTheDocument();

    const expected = await screen.findByRole("region", { name: "Expected output" });
    expect(within(expected).getByText("576 t")).toBeInTheDocument();
    const camera = screen.getByRole("region", { name: "Camera estimate" });
    expect(within(camera).getByText("552 t")).toBeInTheDocument();
    expect(within(camera).getByText("Simulated – pilot pending")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Measured output" })).getByText("520 t")).toBeInTheDocument();
    expect(screen.getByText("101 L")).toBeInTheDocument();
    expect(screen.getByText("139 L")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "How Camera estimate was worked out" })).toBeInTheDocument();

    expect(screen.getByText(/Manufacturer sheet, checked against 3 shifts/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Next actions" })).not.toBeInTheDocument(); // returned
  });

  it("shows a camera-problem banner when the machine's camera is stale (INV-14)", async () => {
    server.use(
      http.get(`${MOCK_API}/cameras`, () =>
        HttpResponse.json({
          items: [
            {
              id: "cam_ex01",
              name: "EX 01 scoop camera",
              purpose: "scoop_count",
              assigned_equipment_code: "EX 01",
              health: "stale",
              last_frame_at: "2026-11-26T09:20:00Z",
              simulated: true,
            },
          ],
          next_cursor: null,
          limit_applied: 200,
        }),
      ),
    );
    renderApp("/deployments/dep_ex01");
    await signIn("farai");
    expect(await screen.findByText(/Camera problem: EX 01 scoop camera is stale/)).toBeInTheDocument();
    expect(screen.getByText(/No delay alerts are raised for EX 01/)).toBeInTheDocument();
  });

  it("explains SECTION_FORBIDDEN for a deployment in another section", async () => {
    // ADD-37: Site managers are site-wide, so the server's answer is simulated (INV-20: always handled).
    server.use(
      http.get(`${MOCK_API}/deployments/dep_ex02`, () =>
        HttpResponse.json(
          { type: "about:blank", title: "Outside your sections", status: 403, code: "SECTION_FORBIDDEN", detail: "South pit is not one of your sections." },
          { status: 403 },
        ),
      ),
    );
    renderApp("/deployments/dep_ex02"); // South pit
    await signIn("farai");
    expect(await screen.findByText("Outside your sections")).toBeInTheDocument();
    expect(screen.getByText(/South pit is not one of your sections/)).toBeInTheDocument();
  });

  it("runs the whole lifecycle with only the valid actions offered", async () => {
    const { user } = await releaseAndOpen();
    // ADD-76: "Change operator" is offered while the machine is out, never once it has finished.
    expect(actionNames()).toEqual(["Depart", "Cancel release", "Change operator"]);

    await doAction(user, "Depart");
    await waitFor(() => expect(actionNames()).toEqual(["Start work", "Fuel added", "Change operator"]));
    await doAction(user, "Start work");
    await waitFor(() => expect(actionNames()).toEqual(["Pause", "Fuel added", "Finish", "Change operator"]));

    // Pause needs a reason and the engine question (INV-12).
    await user.click(within(actions()).getByRole("button", { name: "Pause" }));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record pause" }));
    expect(await within(dialog).findByText("Give the reason for the pause")).toBeInTheDocument();
    expect(within(dialog).getByText("Say whether the engine is still running")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Reason for the pause"), "Waiting for trucks");
    await user.click(within(dialog).getByRole("radio", { name: "Yes, running" }));
    await user.click(within(dialog).getByRole("button", { name: "Record pause" }));
    await waitFor(() => expect(actionNames()).toEqual(["Resume", "Fuel added", "Change operator"]));

    await doAction(user, "Resume");
    await doAction(user, "Fuel added", async (d) => {
      await user.type(within(d).getByLabelText("Fuel added (L)"), "40");
      await user.type(within(d).getByLabelText("Where the fuel came from"), "Bowser, slip 1050");
    });

    // Finish without a measurement needs a reason; it is shown as "Not measured — …" (INV-10).
    await user.click(within(actions()).getByRole("button", { name: "Finish" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record finish" }));
    expect(await within(dialog).findByText("Say how it was measured")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: "Not measured yet" }));
    await user.type(within(dialog).getByLabelText("Why there is no measurement"), "Weighbridge down");
    await user.click(within(dialog).getByRole("button", { name: "Record finish" }));
    await waitFor(() => expect(actionNames()).toEqual(["Return", "Fuel added"]));
    const measured = await screen.findByRole("region", { name: "Measured output" });
    await waitFor(() => expect(within(measured).getByText("Not measured — Weighbridge down")).toBeInTheDocument());

    await doAction(user, "Return");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Next actions" })).not.toBeInTheDocument());
    // (8 dialogs against the mock API take longer than the default timeout.)
    const kinds = within(screen.getByRole("list", { name: "Timeline" }))
      .getAllByRole("listitem")
      .map((li) => li.querySelector("span.font-semibold")?.textContent);
    expect(kinds).toEqual(["Released", "Departed", "Work started", "Paused", "Resumed", "Fuel added", "Finished", "Returned"]);
  }, 30_000);

  it("cancels an undeparted release only with a reason (INV-08)", async () => {
    const { user } = await releaseAndOpen();
    await user.click(within(actions()).getByRole("button", { name: "Cancel release" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel release" }));
    expect(await within(dialog).findByText("Give the reason for cancelling")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Reason for cancelling"), "Hydraulic leak found at inspection");
    await user.click(within(dialog).getByRole("button", { name: "Cancel release" }));
    expect(await screen.findByText("Reason: Hydraulic leak found at inspection")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Next actions" })).not.toBeInTheDocument();
  });

  it("keeps a failed action visible with Retry, which resends the same Idempotency-Key (INV-09, INV-23)", async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(
        `${MOCK_API}/deployments/:id/depart`,
        ({ request }) => {
          keys.push(request.headers.get("Idempotency-Key"));
          return HttpResponse.error();
        },
        { once: true },
      ),
    );
    const { user, id } = await releaseAndOpen();
    await user.click(within(actions()).getByRole("button", { name: "Depart" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record departure" }));
    expect(await within(dialog).findByText("Not saved")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mockApi.runtime.idempotency.has(`usr_farai ${keys[0]}`)).toBe(true);
    expect(mockApi.runtime.db().events.filter((e) => e.deployment_id === id && e.kind === "departed")).toHaveLength(1);
  });

  it("maps a server SEQUENCE_VIOLATION back onto the time field (INV-07)", async () => {
    server.use(
      http.post(
        `${MOCK_API}/deployments/:id/depart`,
        () =>
          HttpResponse.json(
            {
              type: "about:blank",
              title: "Not allowed at this stage",
              status: 409,
              code: "SEQUENCE_VIOLATION",
              detail: "This cannot be before the release (10:00).",
              errors: [{ field: "occurred_at", message: "This cannot be before the release (10:00)." }],
            },
            { status: 409 },
          ),
        { once: true },
      ),
    );
    const { user } = await releaseAndOpen();
    await user.click(within(actions()).getByRole("button", { name: "Depart" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record departure" }));
    expect(await within(dialog).findByText("This cannot be before the release (10:00).", { selector: "[data-slot=field-error]" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Departed at")).toHaveAttribute("aria-invalid", "true");
  });
});

describe("Deployments list", () => {
  it("filters by status", async () => {
    const router = renderApp("/deployments");
    const user = await signIn("farai");
    const list = await screen.findByRole("list", { name: "Deployments" });
    expect(within(list).getAllByRole("link")).toHaveLength(3); // EX 01, FL 01 and South pit's EX 02 (ADD-37)
    await user.click(screen.getByRole("button", { name: "Returned" }));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Deployments" })).getAllByRole("link")).toHaveLength(1));
    expect(screen.getByRole("link", { name: /EX 01/ })).toHaveAttribute("href", "/deployments/dep_ex01");
    expect(router.state.location.search).toBe("?status=returned");
    expect(screen.getByRole("button", { name: "Returned" })).toHaveAttribute("aria-pressed", "true");
  });
});
