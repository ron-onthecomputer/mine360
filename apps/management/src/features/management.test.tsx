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

describe("Overview", () => {
  it("shows today's figures, each linked to its records, with expected and measured side by side", async () => {
    renderApp("/");
    await signIn("manager");
    const output = await screen.findByRole("region", { name: "Output today" });
    expect(within(output).getByText("Expected")).toBeInTheDocument();
    expect(within(output).getByText("Measured")).toBeInTheDocument();
    expect(within(output).getByText(/520\s?t/)).toBeInTheDocument(); // EX 01 measured; never merged with the plan

    const cash = screen.getByRole("region", { name: "Cash needing explanation" });
    expect(within(cash).getByText("Released cash without receipts or change")).toBeInTheDocument();
    expect(within(cash).getByRole("link", { name: /Requests with a balance/ })).toHaveAttribute("href", "/cash?filter=unexplained");
    expect(within(screen.getByRole("region", { name: "Fuel concerns" })).getByRole("link")).toHaveAttribute("href", "/fuel");
    const machines = screen.getByRole("region", { name: "Machines by state" });
    expect(within(machines).getByRole("link", { name: /Live Map/ })).toHaveAttribute("href", "/map");
    expect(within(within(machines).getByRole("list", { name: "Machine counts" })).getByText("No signal")).toBeInTheDocument();
    // #10: every machine opens to its evidence.
    expect(within(machines).getByRole("link", { name: /^EX 01:/ })).toHaveAttribute("href", expect.stringContaining("/equipment/shift-work?deployment="));
  });

  it("lists today's deployments with the release → departure gap and every departure source", async () => {
    renderApp("/");
    await signIn("manager");
    const panel = await screen.findByRole("region", { name: "Today's deployments" });
    const ex01 = (await within(panel).findByRole("link", { name: "EX 01" })).closest("tr") as HTMLElement;
    await waitFor(() => expect(ex01).toHaveTextContent("Released 07:00 → departed 07:18 · gap 18 min"));
    expect(within(ex01).getByText("Camera")).toBeInTheDocument();
    expect(within(ex01).getByText(/Manual · by Farai Ncube/)).toBeInTheDocument();
  });

  it("shows the latest alerts with links into this app", async () => {
    renderApp("/");
    await signIn("manager");
    const alerts = await screen.findByRole("region", { name: "Latest alerts" });
    const link = await within(alerts).findByRole("link", { name: "EX 02 departure confirmed by GPS only" }).catch(() => null);
    const anyLink = link ?? within(alerts).getAllByRole("link")[0];
    expect(anyLink?.getAttribute("href")).toMatch(/^\/(cash|map|equipment|cameras|fuel|production|people|reports)/);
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
