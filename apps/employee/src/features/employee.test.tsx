import type * as Offline from "@mine360/offline";
import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockApi, server } from "../test/setup";
import { MOCK_API, renderApp, setOnline, signIn } from "../test/utils";

// jsdom has no canvas: the photo is used as chosen instead of being compressed.
vi.mock("@mine360/offline", async (importOriginal) => {
  const actual = await importOriginal<typeof Offline>();
  return {
    ...actual,
    compressPhoto: async (file: Blob) => ({ blob: file, dataUrl: await actual.blobToDataUrl(file), width: 800, height: 600 }),
  };
});

const INSIDE = { latitude: -17.1003, longitude: 31.0497, accuracy: 8 };
const OUTSIDE = { latitude: -17.3, longitude: 31.3, accuracy: 15 };

function mockPosition(coords: { latitude: number; longitude: number; accuracy: number }) {
  const getCurrentPosition = vi.fn((ok: PositionCallback) => ok({ coords, timestamp: Date.now() } as GeolocationPosition));
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
  return getCurrentPosition;
}

/** Records the Idempotency-Key of every POST to a path. */
function recordKeys(path: string) {
  const keys: string[] = [];
  const listener = ({ request }: { request: Request }) => {
    if (request.method === "POST" && new URL(request.url).pathname.endsWith(path)) keys.push(request.headers.get("idempotency-key") ?? "");
  };
  server.events.on("request:start", listener);
  return { keys, stop: () => server.events.removeListener("request:start", listener) };
}

const clockEventsOf = (id: string) => mockApi.runtime.db().clockEvents.filter((c) => c.employee_id === id);

beforeEach(() => {
  setOnline(true);
});
afterEach(() => {
  setOnline(true);
});

/** ADD-40: the employee_self_clock feature flag (off in the seed). */
function setSelfClock(enabled: boolean) {
  const flag = mockApi.runtime.db().featureFlags.find((f) => f.key === "employee_self_clock");
  if (!flag) throw new Error("employee_self_clock flag missing from the seed");
  flag.enabled = enabled;
}

describe("Today", () => {
  it("shows my machine, section, planned times and status", async () => {
    renderApp("/");
    await signIn("employee");
    expect(await screen.findByText("EX 01", { selector: "p" })).toBeInTheDocument();
    expect(await screen.findByText("North pit")).toBeInTheDocument();
    expect(screen.getByText("Returned")).toBeInTheDocument();
    expect(screen.getByText("Planned start").nextElementSibling).toHaveTextContent("07:00");
  });
});

describe("my machine's task plan (ADD-48)", () => {
  it("shows what EX 01 does when, as the Site manager planned it", async () => {
    renderApp("/");
    await signIn("employee");
    const card = (await screen.findByRole("heading", { name: "My machine's plan" })).closest("section") as HTMLElement;
    expect(within(card).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "08:15–09:00Scraping / stripping",
      "09:00–12:30Loading tippers",
      "12:30–13:15Stockpiling",
    ]);
  });
});

describe("clocked in by the Site manager (ADD-40)", () => {
  it("has no clock button and shows when the manager clocked me in, as Manual (by them)", async () => {
    renderApp("/");
    await signIn("employee");
    expect(await screen.findByText(/^Clocked in at/)).toHaveTextContent("Clocked in at 06:40");
    expect(screen.getByText("Manual · by Farai Ncube")).toBeInTheDocument();
    expect(screen.getByText("Your manager clocks you out at the end of the shift.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Clock (in|out)/ })).not.toBeInTheDocument();
    expect(await screen.findByText("Get clocked in by your manager")).toBeInTheDocument(); // the day's task
  });

  it("says I am waiting to be clocked in until the manager does it", async () => {
    const db = mockApi.runtime.db();
    db.clockEvents = db.clockEvents.filter((c) => c.id !== "clk_tinashe");
    renderApp("/");
    await signIn("employee");
    expect(await screen.findByText("Waiting to be clocked in by your manager")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Clock (in|out)/ })).not.toBeInTheDocument();
  });

  it("shows the manager's clock-in in History without a location", async () => {
    renderApp("/history");
    await signIn("employee");
    const manual = await screen.findAllByText("Manual · by Farai Ncube");
    expect(manual.length).toBeGreaterThan(0);
    expect(screen.getAllByText(/your phone/).length).toBeGreaterThan(0); // yesterday's own clock-ins
  });
});

describe("self clock-in (flag employee_self_clock on)", () => {
  beforeEach(() => setSelfClock(true));

  it("clocks out with the location; outside the boundary it still saves and warns", async () => {
    mockPosition(OUTSIDE);
    renderApp("/");
    const user = await signIn("employee");
    const before = clockEventsOf("usr_tinashe").length;
    await user.click(await screen.findByRole("button", { name: "Clock out" }));
    expect(await screen.findByText(/outside the site boundary/, { selector: "[data-slot=alert-title]" })).toBeInTheDocument();
    expect(screen.getByText(/Your manager will see that you were outside the site \(accuracy ±15 m\)/)).toBeInTheDocument();
    expect(clockEventsOf("usr_tinashe")).toHaveLength(before + 1);
    expect(clockEventsOf("usr_tinashe").at(-1)).toMatchObject({ kind: "out", inside_site: false, accuracy_m: 15 });
  });

  it("is idempotent: 'Not saved — Retry' resends the same position with the same key and records once", async () => {
    mockPosition(INSIDE);
    renderApp("/");
    const user = await signIn("employee");
    const recorder = recordKeys("/clock-events");
    // The first answer is lost after the server saved it.
    let first = true;
    server.use(
      http.post(`${MOCK_API}/clock-events`, async ({ request }) => {
        if (!first) return undefined;
        first = false;
        await fetch(new Request(request.url, { method: "POST", headers: request.headers, body: await request.text() }));
        return HttpResponse.error();
      }),
    );
    try {
      const before = clockEventsOf("usr_tinashe").length;
      await user.click(await screen.findByRole("button", { name: "Clock out" }));
      expect(await screen.findByText(/Not saved —/)).toBeInTheDocument();
      expect(screen.getByText("Location found (accuracy ±8 m)")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Retry clock out" }));
      expect(await screen.findByText(/^Clocked out at/)).toBeInTheDocument();
      expect(new Set(recorder.keys).size).toBe(1);
      expect(recorder.keys.length).toBeGreaterThanOrEqual(2);
      expect(clockEventsOf("usr_tinashe")).toHaveLength(before + 1);
    } finally {
      recorder.stop();
    }
  });

  it("needs a connection to clock in or out (INV-23)", async () => {
    renderApp("/");
    await signIn("employee");
    await screen.findByText(/^Last: /);
    setOnline(false);
    // Clock in/out and every other server-only action on Today (checklists) say "Needs connection".
    const buttons = await screen.findAllByRole("button", { name: /Needs connection/ });
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(b).toBeDisabled();
  });

  it("explains a blocked location instead of clocking without it", async () => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) => fail({ code: 1 } as GeolocationPositionError) },
    });
    renderApp("/");
    const user = await signIn("employee");
    const before = clockEventsOf("usr_tinashe").length;
    await user.click(await screen.findByRole("button", { name: "Clock out" }));
    expect(await screen.findByText(/Location is blocked/)).toBeInTheDocument();
    expect(clockEventsOf("usr_tinashe")).toHaveLength(before);
  });
});

/** Reports sent by Tinashe (the seed already holds a supervisor's breakdown report). */
const myReports = () => mockApi.runtime.db().problemReports.filter((p) => p.reported_by_id === "usr_tinashe");

describe("Report problem (outbox, INV-22)", () => {
  it("saves offline, shows 'Waiting to send (1)', then sends once when back online", async () => {
    renderApp("/report-problem");
    const user = await signIn("employee");
    const save = await screen.findByRole("button", { name: "Save and send report" });
    await waitFor(() => expect(save).toBeEnabled());
    setOnline(false);

    await user.type(screen.getByLabelText("What is the problem?"), "Bucket tooth missing on EX 01");
    await user.click(save);
    expect(await screen.findByRole("link", { name: "Outbox: Waiting to send (1)" })).toBeInTheDocument();
    expect(myReports()).toHaveLength(0);

    act(() => setOnline(true));
    await waitFor(() => expect(myReports()).toHaveLength(1), { timeout: 5000 });
    expect(await screen.findByRole("link", { name: "Outbox: nothing waiting to send" })).toBeInTheDocument();
    const mine = screen.getByRole("region", { name: "Your reports on this phone" });
    expect(within(mine).getByText("Sent ✓")).toBeInTheDocument();
  });

  it("warns on sign-out while a report waits; the report stays for this user and sends on the next sign-in", async () => {
    renderApp("/report-problem");
    const user = await signIn("employee");
    const save = await screen.findByRole("button", { name: "Save and send report" });
    await waitFor(() => expect(save).toBeEnabled());
    setOnline(false);
    await user.type(screen.getByLabelText("What is the problem?"), "Seat belt broken");
    await user.click(save);
    await screen.findByRole("link", { name: "Outbox: Waiting to send (1)" });

    await user.click(screen.getByRole("button", { name: /account|Tinashe/i }));
    await user.click(await screen.findByRole("menuitem", { name: /sign out/i }));
    const dialog = await screen.findByRole("dialog", { name: "1 report is not sent yet" });
    // Still offline: sign-out must not wait for the network.
    await user.click(within(dialog).getByRole("button", { name: "Sign out anyway" }));
    expect(await screen.findByLabelText("Phone or email")).toBeInTheDocument();
    expect(myReports()).toHaveLength(0);

    // The report stayed in Tinashe's outbox on the phone: it is there when he signs in again, and sends.
    setOnline(true);
    await signIn("employee");
    await waitFor(() => expect(myReports()).toHaveLength(1), { timeout: 5000 });
    expect(myReports()[0]?.description).toBe("Seat belt broken");
  });
});

describe("Receipts", () => {
  it("shows the unexplained balance and uploads a receipt against a released request", async () => {
    renderApp("/receipts");
    const user = await signIn("employee");
    const card = (await screen.findByText("Grease and rags for EX 01")).closest("[data-slot=card]") as HTMLElement;
    expect(within(card).getByText("Still to explain").nextElementSibling).toHaveTextContent("$40.00");

    await user.click(within(card).getByRole("button", { name: "Upload receipt" }));
    expect(await within(card).findByText("Enter the amount, e.g. 18.50")).toBeInTheDocument();
    expect(within(card).getByText("Take or choose a photo of the receipt")).toBeInTheDocument();

    await user.type(within(card).getByLabelText("Amount on the receipt (USD)"), "38.50");
    const photo = new File([new Uint8Array([255, 216, 255, 224])], "receipt.jpg", { type: "image/jpeg" });
    await user.upload(within(card).getByLabelText("Take a photo or choose a file"), photo);
    await within(card).findByRole("img", { name: "receipt to upload" });
    // jsdom's FormData cannot be parsed by the Node side of MSW, so this one route is stubbed here;
    // the multipart body itself is checked in Node by packages/api-client/src/multipart.test.ts.
    const sent: { key: string | null; type: string | null }[] = [];
    server.use(
      http.post(`${MOCK_API}/cash-requests/cr_north_grease/receipts`, ({ request }) => {
        sent.push({ key: request.headers.get("idempotency-key"), type: request.headers.get("content-type") });
        return HttpResponse.json(
          { id: "rc_new", amount: { amount: "38.50", currency: "USD" }, file_url: "about:blank", status: "submitted", verified_by_name: null },
          { status: 201 },
        );
      }),
    );
    await user.click(within(card).getByRole("button", { name: "Upload receipt" }));
    expect(await screen.findByText("Receipt for USD 38.50 sent for checking")).toBeInTheDocument();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.key).toBeTruthy();
    expect(sent[0]?.type).toContain("multipart/form-data");
    expect(within(card).getByLabelText("Amount on the receipt (USD)")).toHaveValue("");
  });

  it("only offers uploads for released cash (approved but not released has no form)", async () => {
    renderApp("/receipts");
    await signIn("employee");
    const card = (await screen.findByText("Bus fare to collect a filter from Bindura")).closest("[data-slot=card]") as HTMLElement;
    expect(within(card).queryByRole("button", { name: "Upload receipt" })).not.toBeInTheDocument();
  });
});

describe("My work and History", () => {
  it("lists my deployment with each time and its source separately (INV-01, INV-02)", async () => {
    renderApp("/my-work");
    await signIn("employee");
    const times = await screen.findByRole("list", { name: "Recorded times" });
    const rows = within(times).getAllByRole("listitem").map((li) => li.textContent);
    expect(rows.filter((r) => r?.startsWith("Departed"))).toHaveLength(2);
    expect(within(times).getAllByText("Camera").length).toBeGreaterThan(0);
    expect(within(times).getAllByText(/Manual · by Farai Ncube/).length).toBeGreaterThan(0);
    for (const label of ["Released", "Work started", "Finished", "Returned"]) expect(within(times).getByText(label)).toBeInTheDocument();
  });

  it("shows my clock-ins by day with inside/outside and accuracy", async () => {
    renderApp("/history");
    await signIn("employee");
    const days = await screen.findByRole("list", { name: "Days" });
    expect(within(days).getAllByRole("region").length).toBeGreaterThanOrEqual(2);
    expect(within(days).getAllByText("Clocked in").length).toBeGreaterThanOrEqual(2);
    expect(within(days).getByText("Clocked out")).toBeInTheDocument();
    expect(within(days).getAllByText("Inside site").length).toBeGreaterThan(0);
  });
});
