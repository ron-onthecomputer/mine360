import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { mockApi, server } from "../test/setup";
import { MOCK_API, renderApp, signIn } from "../test/utils";

/** Captures files the page hands to the browser for download. */
function captureDownloads() {
  const blobs: Blob[] = [];
  const create = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return `blob:mock/${blobs.length}`;
  });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  return { blobs, restore: () => click.mockRestore() };
}

const text = (blob: Blob | undefined) => (blob ? blob.text() : Promise.resolve(""));

afterEach(() => vi.restoreAllMocks());

describe("Overview (ADD-82)", () => {
  it("follows the day: readiness, five plans, work now, production and resources, then what needs action", async () => {
    renderApp("/");
    await signIn("manager");
    await screen.findByRole("region", { name: "Today's readiness" });
    const steps = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(steps.slice(0, 5)).toEqual(["1Today's readiness", "2Today's five plans", "3Work happening now", "4Production and resources", "5Needs your action"]);
  });

  it("shows readiness honestly: no invented weather, people and machines from the server", async () => {
    renderApp("/");
    await signIn("manager");
    const weather = await screen.findByRole("region", { name: "Weather" });
    // ADD-79: the demo's forecast is marked simulated; the point says "please confirm"; the Site manager's look is shown.
    expect(await within(weather).findByText("Clear sky, haul roads dry")).toBeInTheDocument();
    expect(await within(weather).findByText(/please confirm/)).toBeInTheDocument();
    expect(weather).toHaveTextContent("Simulated");
    const people = screen.getByRole("region", { name: "People" });
    expect(within(people).getByRole("link", { name: /Attendance/ })).toHaveAttribute("href", "/shift/attendance");
    const machines = screen.getByRole("region", { name: "Machines" });
    expect(within(machines).getByRole("link", { name: "TT 02" })).toHaveAttribute("href", expect.stringContaining("/equipment/"));
  });

  it("shows the five plans with real records and says which are not set up (ADD-68)", async () => {
    renderApp("/");
    await signIn("manager");
    const plans = await screen.findByRole("list", { name: "The five plans" });
    const ore = within(plans).getByText("Ore day plan").closest("li") as HTMLElement;
    expect(within(ore).getByText("Planned")).toBeInTheDocument();
    expect(ore).toHaveTextContent("Tatenda Moyo");
    const wash = within(plans).getByText("Wash plant").closest("li") as HTMLElement;
    expect(within(wash).getByText("Recorded")).toBeInTheDocument();
    // ADD-69/70 (additions.md Phase 4): the wash plant target and today's planned recovery are real records.
    expect(wash).toHaveTextContent("520 t feed · 500 t processed (shift targets)");
    const clean = within(plans).getByText("Clean production").closest("li") as HTMLElement;
    expect(within(clean).getByText("Planned")).toBeInTheDocument();
    expect(clean).toHaveTextContent("gold expected (estimate)");
    // ADD-71 (Phase 7): today's lunch is planned from attendance and the stores.
    const kitchen = within(plans).getByText("Kitchen").closest("li") as HTMLElement;
    expect(within(kitchen).getByText("Planned")).toBeInTheDocument();
    expect(kitchen).toHaveTextContent("Lunch 20 portions");
    expect(kitchen).toHaveTextContent("Short: Beef: 1 kg short");
    // ADD-74 (Phase 8): this week's pay run waits for an executive.
    const salary = within(plans).getByText("Salary").closest("li") as HTMLElement;
    expect(salary.querySelector('[data-status="planned"]')).toHaveTextContent("Planned"); // a word, not colour alone
    // The monthly line is pro rata by the month's days, so the total depends on today's month.
    expect(salary).toHaveTextContent(/\$\d+\.\d{2} due/);
    expect(salary).toHaveTextContent("4 employee(s) have no pay terms");
  });

  it("shows output and fuel with plan, estimate and measurement apart (INV-11, INV-18)", async () => {
    renderApp("/");
    await signIn("manager");
    const output = await screen.findByRole("region", { name: "Output today" });
    expect(within(output).getByText("Expected")).toBeInTheDocument();
    expect(within(output).getByText("Measured")).toBeInTheDocument();
    expect(within(output).getByText(/520\s?t/)).toBeInTheDocument();
    const fuel = screen.getByRole("region", { name: "Fuel" });
    const today = await within(fuel).findByLabelText("Fuel today");
    expect(today).toHaveTextContent("Planned (L)");
    expect(today).toHaveTextContent("Issued (L)");
    expect(today).toHaveTextContent("Used (L) · estimate");
  });

  it("lists work happening now with scheduled hours and the release → departure gap with every source", async () => {
    renderApp("/");
    await signIn("manager");
    const panel = await screen.findByRole("region", { name: "Work happening now" });
    const ex01 = (await within(panel).findByRole("link", { name: "EX 01" })).closest("tr") as HTMLElement;
    await waitFor(() => expect(ex01).toHaveTextContent("Released 07:00 → departed 07:18 · gap 18 min"));
    expect(within(ex01).getByText("Camera")).toBeInTheDocument();
    expect(within(ex01).getByText(/Manual · by Farai Ncube/)).toBeInTheDocument();
  });

  it("puts what needs action last but flags critical problems at the top, each count opening its list", async () => {
    renderApp("/");
    await signIn("manager");
    expect(await screen.findByRole("link", { name: /critical problems? needs? you/ })).toHaveAttribute("href", "#needs-action");
    const action = screen.getByRole("region", { name: "Needs your action" });
    expect(within(action).getByRole("region", { name: "Needs attention" })).toBeInTheDocument();
    const waiting = within(action).getByRole("list", { name: "Records and requests waiting for you" });
    expect(within(waiting).getByRole("link", { name: /Missing receipts/ })).toHaveAttribute("href", "/cash?filter=unexplained");
  });
});

describe("Equipment register", () => {
  it("lists machines and opens one with its operating figures newest first", async () => {
    renderApp("/equipment/register");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Open EX 01" }));
    const versions = await screen.findByRole("list", { name: "Versions, newest first" });
    const items = within(versions).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0] as HTMLElement).getByText("Current")).toBeInTheDocument();
    expect(items[0]).toHaveTextContent("Manufacturer sheet, checked against 3 shifts");
    expect(within(items[1] as HTMLElement).getByText("Earlier version")).toBeInTheDocument();
    expect(items[0]).toHaveTextContent(/Working fuel\s*20\s?L\/h/);
  });

  it("shows TANK_MISMATCH as a matter for a Site manager and does not save", async () => {
    renderApp("/equipment/register?machine=eq_ex01");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "New version" }));
    const form = screen.getByRole("form", { name: "New operating figures for EX 01" });
    const tank = within(form).getByLabelText("Tank capacity (L)");
    await user.clear(tank);
    await user.type(tank, "320");
    await user.type(within(form).getByLabelText("Where the figures come from"), "Measured with a dipstick");
    const before = mockApi.runtime.db().profiles.length;
    await user.click(within(form).getByRole("button", { name: "Save new version" }));
    expect(await within(form).findByText(/a Site manager must resolve it/)).toBeInTheDocument();
    expect(within(form).getByLabelText("Tank capacity (L)")).toHaveAttribute("aria-invalid", "true");
    expect(within(form).queryByRole("button", { name: /register|machine record/i })).not.toBeInTheDocument();
    expect(mockApi.runtime.db().profiles).toHaveLength(before);
  });

  it("adds a new version instead of editing the old one", async () => {
    renderApp("/equipment/register?machine=eq_ex01");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "New version" }));
    const form = screen.getByRole("form", { name: "New operating figures for EX 01" });
    const working = within(form).getByLabelText("Working fuel (L/h)");
    await user.clear(working);
    await user.type(working, "21");
    await user.type(within(form).getByLabelText("Where the figures come from"), "Fuel log, 5 shifts in November");
    expect(within(form).getByText("Tatenda Moyo")).toBeInTheDocument(); // the checker
    await user.click(within(form).getByRole("button", { name: "Save new version" }));

    const versions = await screen.findByRole("list", { name: "Versions, newest first" });
    await waitFor(() => expect(within(versions).getAllByRole("listitem")).toHaveLength(3));
    const [newest, previous] = within(versions).getAllByRole("listitem");
    expect(newest).toHaveTextContent("Fuel log, 5 shifts in November");
    expect(newest).toHaveTextContent(/checked by Tatenda Moyo/);
    expect(previous).toHaveTextContent(/Working fuel\s*20\s?L\/h/); // unchanged
  });

  it("hides 'New version' from a role that cannot change figures (INV-20)", async () => {
    renderApp("/equipment/register?machine=eq_ex01");
    await signIn("storekeeper");
    await screen.findByRole("list", { name: "Versions, newest first" });
    expect(screen.queryByRole("button", { name: "New version" })).not.toBeInTheDocument();
  });
});

describe("Allocations", () => {
  it("shows each machine's bookings for the day as bars", async () => {
    renderApp("/equipment/allocations");
    await signIn("manager");
    const tt01 = await screen.findByRole("list", { name: "TT 01 bookings" });
    const bars = within(tt01).getAllByRole("listitem");
    expect(bars.length).toBeGreaterThanOrEqual(2); // support for EX 01 in the morning, then for FL 01
    expect(tt01).toHaveTextContent("FL 01 deployment, support (truck), planned 14:45–17:30");
    expect(within(await screen.findByRole("list", { name: "EX 01 bookings" })).getByText(/EX 01 deployment, main machine/)).toBeInTheDocument();
  });
});

describe("Shift work", () => {
  it("shows each time separately with its source, pauses, and expected / camera / measured output", async () => {
    renderApp("/equipment/shift-work");
    await signIn("manager");
    const table = await screen.findByRole("table", { name: /Shift work on/ });
    const ex01 = (await within(table).findByText("EX 01")).closest("tr") as HTMLElement;
    await waitFor(() => expect(ex01).toHaveTextContent("10:30–10:45 Hydraulic hose check (engine off)"));
    expect(within(ex01).getAllByText("Camera").length).toBeGreaterThanOrEqual(2); // departure and return
    expect(within(ex01).getAllByText(/Manual · by Farai Ncube/).length).toBeGreaterThan(0);
    expect(ex01).toHaveTextContent(/520\s?t/);
    expect(within(ex01).getByText("Simulated – pilot pending")).toBeInTheDocument();
    for (const kind of ["Expected", "Camera est.", "Measured"]) expect(within(ex01).getAllByText(kind).length).toBeGreaterThan(0);

    const fl01 = within(table).getByText("FL 01").closest("tr") as HTMLElement;
    await waitFor(() => expect(fl01).toHaveTextContent("Not finished yet"));
    expect(fl01).not.toHaveTextContent(/\b0\s?t\b/);
  });

  it("opens one deployment from a link and exports CSV with the period and limit first", async () => {
    const downloads = captureDownloads();
    renderApp("/equipment/shift-work?deployment=dep_ex01");
    const user = await signIn("manager");
    expect(await screen.findByText("Showing one deployment")).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: /Shift work on/ });
    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(2)); // header + EX 01
    const exportButton = screen.getByRole("button", { name: "Export CSV" });
    await waitFor(() => expect(exportButton).toBeEnabled());
    await user.click(exportButton);
    const csv = await text(downloads.blobs[0]);
    const lines = csv.replace(String.fromCharCode(0xfeff), "").split(/\r?\n/);
    expect(lines[0]).toBe("Mine360 shift work");
    expect(lines[1]).toMatch(/^Period \(Africa\/Harare\),.*00:00 to .*00:00 \(end excluded\)/);
    expect(lines[2]).toMatch(/^Record limit,/);
    expect(csv).toContain("Departed (all sources)");
    expect(csv).toMatch(/07:18 \(Camera\); 07:20 \(Manual · by Farai Ncube\)/);
    downloads.restore();
  });
});

describe("Reports", () => {
  it("downloads the equipment CSV for a period and shows its first rows (period and limit)", async () => {
    const downloads = captureDownloads();
    renderApp("/equipment/reports");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Last 7 days" }));
    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    expect(await screen.findByText(/^Downloaded mine360-equipment-/)).toBeInTheDocument();
    expect(screen.getByText(/^Period \(Africa\/Harare\): /)).toBeInTheDocument();
    expect(screen.getByText(/^Record limit: 200/)).toBeInTheDocument();
    expect(downloads.blobs).toHaveLength(1);
    downloads.restore();
  });

  it("checks the period", async () => {
    renderApp("/equipment/reports");
    const user = await signIn("manager");
    const to = await screen.findByLabelText("Last day (included)");
    await user.clear(to);
    await user.type(to, "2020-01-01");
    await user.click(screen.getByRole("button", { name: "Download CSV" }));
    expect(await screen.findByText("Must be on or after the first day")).toBeInTheDocument();
  });

  it("shows the server's refusal when an export is not allowed (INV-20)", async () => {
    server.use(
      http.get(`${MOCK_API}/reports/equipment`, () =>
        HttpResponse.json(
          { type: "about:blank", title: "Forbidden", status: 403, code: "FORBIDDEN", detail: "Exports are switched off for your role." },
          { status: 403, headers: { "Content-Type": "application/problem+json" } },
        ),
      ),
    );
    renderApp("/equipment/reports");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Download CSV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Exports are switched off for your role.");
  });
});
