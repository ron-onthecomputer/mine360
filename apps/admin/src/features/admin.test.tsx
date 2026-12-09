import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Providers } from "../app/providers";
import { routes } from "../app/routes";
import { server } from "../test/setup";
import { useHealthHistory } from "./health/lib/history-store";

const MOCK_API = "http://mock.test/api/v1";

function renderApp(path = "/") {
  render(
    <Providers>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </Providers>,
  );
}

async function signIn(alias = "admin") {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Phone or email"), alias);
  await user.type(screen.getByLabelText("Password"), "demo");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  return user;
}

const rowOf = (el: HTMLElement) => el.closest("tr") as HTMLElement;

/** The seeded health reading with some fields replaced. */
function healthOverride(patch: Record<string, unknown>) {
  server.use(
    http.get(`${MOCK_API}/platform/health`, () =>
      HttpResponse.json({
        api: { p95_ms: 182, error_rate: 0.004 },
        db: { ok: true, disk_pct: 41 },
        ingest_lag_s: 3,
        ws_connections: 7,
        last_backup_at: new Date().toISOString(),
        devices: [],
        ...patch,
      }),
    ),
  );
}

beforeEach(() => useHealthHistory.getState().clear());
afterEach(() => vi.useRealTimers());

describe("Health", () => {
  it("shows each platform figure with its unit", async () => {
    renderApp("/");
    await signIn();
    expect(await screen.findByRole("region", { name: "API p95 latency" })).toHaveTextContent("182 ms");
    expect(screen.getByRole("region", { name: "API error rate" })).toHaveTextContent("0.4 %");
    expect(screen.getByRole("region", { name: "Database" })).toHaveTextContent("OK");
    expect(screen.getByRole("region", { name: "Database disk" })).toHaveTextContent("41 %");
    expect(screen.getByRole("region", { name: "Ingest lag" })).toHaveTextContent("3 s");
    expect(screen.getByRole("region", { name: "WebSocket connections" })).toHaveTextContent("7");
    expect(screen.getByRole("region", { name: "Last backup" })).not.toHaveTextContent("Backup overdue");
    expect(screen.getByText(/refreshes every 30 s/)).toBeInTheDocument();
  });

  it("shows the last backup in red when it is older than 26 h", async () => {
    healthOverride({ last_backup_at: new Date(Date.now() - 27 * 3_600_000).toISOString() });
    renderApp("/");
    await signIn();
    const backup = await screen.findByRole("region", { name: "Last backup" });
    expect(backup).toHaveTextContent("Backup overdue — older than 26 h");
    expect(backup.className).toContain("bg-danger-soft");
  });

  it("treats a missing backup as overdue and a down database as a problem", async () => {
    healthOverride({ last_backup_at: null, db: { ok: false, disk_pct: 92 } });
    renderApp("/");
    await signIn();
    const backup = await screen.findByRole("region", { name: "Last backup" });
    expect(backup).toHaveTextContent("No backup recorded");
    expect(backup).toHaveTextContent("Backup overdue");
    expect(screen.getByRole("region", { name: "Database" })).toHaveTextContent("Database is not answering");
    expect(screen.getByRole("region", { name: "Database disk" })).toHaveTextContent("Disk almost full");
  });

  it("refreshes every 30 s and keeps this session's readings for the sparklines", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let calls = 0;
    server.events.on("request:start", ({ request }) => {
      if (request.url.endsWith("/platform/health")) calls += 1;
    });
    renderApp("/");
    await signIn();
    const p95 = await screen.findByRole("region", { name: "API p95 latency" });
    expect(within(p95).getByText("Trend appears after the next refresh.")).toBeInTheDocument();
    const before = calls;
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await waitFor(() => expect(calls).toBe(before + 1));
    expect(await within(p95).findByText(/API p95 latency: 2 readings this session, lowest 182 ms, highest 182 ms/)).toBeInTheDocument();
    server.events.removeAllListeners();
  });
});

describe("Devices", () => {
  it("lists trackers and phones most stale first, with the simulated flag", async () => {
    renderApp("/devices/trackers");
    await signIn();
    const table = await screen.findByRole("table", { name: "GPS trackers and phones" });
    await within(table).findByText("Tracker TT 03");
    const rows = within(table).getAllByRole("row");
    const first = rows[1] as HTMLElement;
    expect(first).toHaveTextContent("Tracker TT 03");
    expect(within(first).getByText("Stale")).toBeInTheDocument();
    expect(first).toHaveAttribute("data-tone", "warning");
    expect(within(first).getByText("Simulated – pilot pending")).toBeInTheDocument();
    expect(within(rowOf(within(table).getByText("Farai Ncube (manager phone)"))).getByText("Real device")).toBeInTheDocument();
  });

  it("filters by data source and type", async () => {
    renderApp("/devices/trackers");
    const user = await signIn();
    const table = await screen.findByRole("table", { name: "GPS trackers and phones" });
    await within(table).findByText("Tracker EX 01");
    await user.selectOptions(screen.getByLabelText("Data source"), "Real devices only");
    expect(within(table).queryByText("Tracker EX 01")).not.toBeInTheDocument();
    expect(within(table).getByText("Tinashe Dube (employee phone)")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Data source"), "Simulated and real");
    await user.selectOptions(screen.getByLabelText("Type"), "Phone");
    expect(within(table).getAllByRole("row")).toHaveLength(3); // header + 2 phones
  });

  it("lists cameras with the offline one first", async () => {
    renderApp("/devices/cameras");
    await signIn();
    const table = await screen.findByRole("table", { name: "Cameras" });
    await within(table).findByText("Stockpile exit camera");
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Stockpile exit camera");
    expect(rows[1]).toHaveAttribute("data-tone", "danger");
    // EX 02's seeded last frame (11:20 today) depends on the time of day, so only the oldest is fixed.
    expect(within(rowOf(within(table).getByText("EX 02 scoop camera"))).getByText("Stale")).toBeInTheDocument();
  });
});

describe("Tenants, audit and flags", () => {
  it("shows tenants and their users, read-only", async () => {
    renderApp("/tenants");
    const user = await signIn();
    const riverbed = await screen.findByRole("region", { name: "Riverbed Mining (Pvt) Ltd" });
    expect(riverbed).toHaveTextContent("Active");
    expect(screen.getByRole("region", { name: "Kadoma Alluvial Co-op" })).toHaveTextContent("Trial");
    const table = screen.getByRole("table", { name: "Users" });
    expect(within(rowOf(await within(table).findByText("Tatenda Moyo"))).getByText("Site manager")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Tenant"), "Kadoma Alluvial Co-op");
    await waitFor(() => expect(within(table).queryByText("Tatenda Moyo")).not.toBeInTheDocument());
    expect(within(rowOf(within(table).getByText("Ropafadzo Moyo"))).getByText("Never signed in")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /edit|add|delete/i })).not.toBeInTheDocument();
  });

  it("searches the audit log", async () => {
    renderApp("/audit");
    const user = await signIn();
    const table = await screen.findByRole("table", { name: "Audit log" });
    await within(table).findAllByRole("row");
    await user.type(screen.getByLabelText("Search the audit log"), "cash.approved");
    // ADD-39: cash outside the budget is approved by the Boss (within it, by the System).
    const row = rowOf(await within(table).findByText("cr_north_busfare"));
    expect(row).toHaveTextContent("cash.approved");
    expect(row).toHaveTextContent("Simba Mutasa");
    expect(row).toHaveTextContent("Owner");
  });

  it("shows feature flags read-only, with Roadmap on unbuilt features", async () => {
    renderApp("/flags");
    await signIn();
    const table = await screen.findByRole("table", { name: "Feature flags" });
    const sms = rowOf(await within(table).findByText("SMS alerts"));
    expect(within(sms).getByText("Roadmap")).toBeInTheDocument();
    expect(within(sms).getByText("Off")).toBeInTheDocument();
    expect(within(rowOf(within(table).getByText("Simulated camera feed"))).getByText("On")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });
});

describe("Roadmap", () => {
  it("lists every planned feature with a Roadmap badge", async () => {
    renderApp("/roadmap");
    await signIn();
    const list = await screen.findByRole("list", { name: "Roadmap features" });
    const features = ["SMS alerts", "WhatsApp alerts", "Push notifications", "Hardware GPS trackers", "Fuel sensors", "Camera scoop-count model", "Native apps"];
    for (const f of features) {
      expect(within(list).getByRole("region", { name: f })).toHaveTextContent(`${f} · Roadmap`);
    }
  });
});
