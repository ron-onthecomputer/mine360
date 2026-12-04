import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi } from "../test/setup";
import { renderApp, signIn } from "../test/utils";

afterEach(() => vi.restoreAllMocks());

describe("Overview command dashboard (docs/role-scope.md §1.1)", () => {
  it("puts critical problems first, each with a word and a link to its evidence (SCP-01, SCP-02)", async () => {
    renderApp("/");
    await signIn("pm");
    const strip = await screen.findByRole("region", { name: "Needs attention" });
    const items = await within(strip).findAllByRole("listitem");
    const severities = items.map((li) => li.getAttribute("data-severity"));
    expect(severities[0]).toBe("critical");
    expect(severities.indexOf("warning")).toBeGreaterThan(severities.lastIndexOf("critical"));
    expect(within(items[0] as HTMLElement).getByText("Critical")).toBeInTheDocument(); // never colour alone
    expect(within(strip).getAllByRole("link", { name: /Open the evidence/ }).length).toBeGreaterThan(0);
  });

  it("acknowledges an alert through the server and removes it from the strip", async () => {
    renderApp("/");
    const user = await signIn("pm");
    const strip = await screen.findByRole("region", { name: "Needs attention" });
    const ack = await within(strip).findByRole("button", { name: "Acknowledge: TT 03 entered the riverbank buffer" });
    await user.click(ack);
    await waitFor(() => expect(mockApi.runtime.db().notifications.find((n) => n.id === "ntf_15")?.acked_at).toBeTruthy());
    await waitFor(() => expect(within(strip).queryByText("TT 03 entered the riverbank buffer")).not.toBeInTheDocument());
  });

  it("shows expected, camera estimate and measured side by side, and broken machines apart from idle (INV-11, SCP-04)", async () => {
    renderApp("/");
    await signIn("pm");
    const output = await screen.findByRole("region", { name: "Output today" });
    expect(within(output).getByRole("region", { name: "Expected output" })).toBeInTheDocument();
    expect(within(output).getByRole("region", { name: "Camera estimate" })).toBeInTheDocument();
    expect(within(within(output).getByRole("region", { name: "Measured output" })).getByText(/520\s?t/)).toBeInTheDocument();
    const machines = screen.getByRole("region", { name: "Machines by state" });
    const needing = within(machines).getByRole("list", { name: "Machines needing attention" });
    expect(within(needing).getByText("TT 02").closest("li")).toHaveTextContent("tyre");
    expect(within(machines).getAllByText("Broken down").length).toBeGreaterThan(0);
    expect(screen.getByRole("region", { name: "Cameras and cycles" })).toHaveTextContent("Simulated – pilot pending"); // INV-25
  });

  it("forecasts for the hours the PM picks, and only as an estimate with its reasons (SCP-03, INV-15)", async () => {
    renderApp("/");
    const user = await signIn("pm");
    const card = await screen.findByRole("region", { name: "Output forecast" });
    await user.selectOptions(within(card).getByLabelText("Forecast for the next (h)"), "2");
    const figure = await within(card).findByRole("region", { name: "Forecast for 2 h" });
    expect(within(figure).getByText("Forecast · Estimate")).toBeInTheDocument();
    // EX 02's camera is stale, so there is no forecast number — the reason is shown instead.
    expect(figure).toHaveTextContent(/EX 02: Camera is stale/);
  });
});

describe("Fuel requests (SCP-10)", () => {
  it("lets the Project Manager approve a supervisor's request", async () => {
    renderApp("/fuel/requests");
    const user = await signIn("pm");
    const card = await screen.findByRole("listitem", { name: "Fuel request: FL 01, 60 L" });
    await user.click(within(card).getByRole("button", { name: "Approve" }));
    await user.click(within(card).getByRole("button", { name: "Approve request" }));
    await within(card).findByText("Approved — waiting for fuel");
    expect(mockApi.runtime.db().fuelRequests.find((f) => f.id === "frq_fl01_topup")).toMatchObject({ state: "approved", decided_by_name: "Tatenda Moyo" });
  });

  it("needs a reason to reject", async () => {
    renderApp("/fuel/requests");
    const user = await signIn("pm");
    const card = await screen.findByRole("listitem", { name: "Fuel request: FL 01, 60 L" });
    await user.click(within(card).getByRole("button", { name: "Reject" }));
    await user.click(within(card).getByRole("button", { name: "Reject request" }));
    expect(await within(card).findByText("Say why the request is rejected")).toBeInTheDocument();
  });

  it("shows bosses the requests without decision buttons (INV-20)", async () => {
    renderApp("/fuel/requests");
    await signIn("boss");
    const card = await screen.findByRole("listitem", { name: "Fuel request: FL 01, 60 L" });
    expect(within(card).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});

describe("Cash (INV-17)", () => {
  it("keeps each figure separate and highlights the unexplained balance", async () => {
    renderApp("/cash?filter=unexplained");
    await signIn("pm");
    const card = await screen.findByRole("listitem", { name: /Cash request: Welding rods/ });
    for (const label of ["Requested", "Released", "Receipts verified", "Returned", "Unexplained"]) {
      expect(within(card).getByText(label)).toBeInTheDocument();
    }
    expect(within(card).getByText("$60.00")).toBeInTheDocument();
  });

  it("approves a request through the server", async () => {
    renderApp("/cash?state=requested");
    const user = await signIn("pm");
    const card = await screen.findByRole("listitem", { name: /Cash request: Drinking water/ });
    await user.click(within(card).getByRole("button", { name: "Approve" }));
    await user.click(within(card).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(mockApi.runtime.db().cashRequests.find((c) => c.id === "cr_north_water")?.state).toBe("approved"));
  });
});

describe("Receipt review (ADD-06, INV-17)", () => {
  it("verifies only after the file was opened and compared, then keeps an acknowledged shortfall visible", async () => {
    const db = mockApi.runtime.db();
    const cash = db.cashRequests.find((c) => c.id === "cr_south_welding");
    if (!cash) throw new Error("seed changed");
    cash.receipts.push({ id: "rc_new", amount: { amount: "10.00", currency: "USD" }, file_url: "data:image/png;base64,iVBORw0KGgo=", status: "submitted", verified_by_name: null });
    renderApp("/cash?request=cr_south_welding");
    const user = await signIn("pm");
    const card = await screen.findByRole("listitem", { name: /Cash request: Welding rods/ });
    const review = await within(card).findByRole("form", { name: /Check receipt of/ });
    expect(within(review).getByRole("checkbox")).toBeDisabled();
    expect(within(card).queryByRole("button", { name: /Acknowledge shortfall/ })).not.toBeInTheDocument();
    await user.click(within(card).getAllByText("Open receipt").at(-1) as HTMLElement);
    await waitFor(() => expect(within(review).getByRole("checkbox")).toBeEnabled());
    await user.click(within(review).getByRole("button", { name: "Verify" }));
    expect(await within(review).findByText("Open the receipt and confirm you compared it")).toBeInTheDocument();
    await user.click(within(review).getByRole("checkbox"));
    await user.click(within(review).getByRole("button", { name: "Verify" }));
    await user.click(await within(card).findByRole("button", { name: /Acknowledge shortfall/ }));
    await user.click(within(card).getByRole("button", { name: "Acknowledge shortfall" }));
    expect(await within(card).findByText("Say why the money is short")).toBeInTheDocument();
    await user.type(within(card).getByLabelText(/short\?$/), "Receipt lost in the rain");
    await user.click(within(card).getByRole("button", { name: "Acknowledge shortfall" }));
    const row = () => db.cashRequests.find((c) => c.id === "cr_south_welding");
    await waitFor(() => expect(row()?.state).toBe("closed"));
    expect(row()?.unexplained.amount).toBe("50.00");
  });
});

describe("Project control: requests from the field (SCP-09)", () => {
  it("lets the PM approve an escalated request (an open one stays with the supervisor, ADD-11) and lists problem reports", async () => {
    renderApp("/project-control");
    const user = await signIn("pm");
    const requests = await screen.findByRole("list", { name: "Open requests" });
    const gloves = await within(requests).findByRole("listitem", { name: "PPE request for Tinashe Dube" });
    expect(within(gloves).getByText("With the section supervisor.")).toBeInTheDocument();
    const shovel = within(requests).getByRole("listitem", { name: "Tools request for Takudzwa Banda" });
    await user.click(within(shovel).getByRole("button", { name: /^Approve:/ }));
    await user.click(within(shovel).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(mockApi.runtime.db().shiftRequests.find((r) => r.id === "srq_takudzwa_shovel")?.state).toBe("approved"));
    const problems = await screen.findByRole("list", { name: "Problem reports" });
    expect(await within(problems).findByText(/TT 02 rear left tyre flat/)).toBeInTheDocument();
  });
});

describe("Reports (INV-26)", () => {
  it("exports the weekly fuel CSV with the period and the record limit first", async () => {
    const blobs: Blob[] = [];
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn((b: Blob) => (blobs.push(b), "blob:x")) });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderApp("/reports?period=week");
    const user = await signIn("pm");
    const button = await screen.findByRole("button", { name: "Export fuel CSV" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    const csv = await (blobs[0] as Blob).text();
    const lines = csv.replace(String.fromCharCode(0xfeff), "").split(/\r\n/);
    expect(lines[0]).toContain("Mine360 fuel reconciliation");
    expect(csv).toMatch(/Period/);
    expect(csv).toMatch(/Record limit/);
    expect(csv).toMatch(/Issued from store \(L\),Recorded in the field \(L\),Estimated use \(L\),Sensor \(L\)/);
  });
});

describe("People (PM: attendance and performance)", () => {
  it("shows today's attendance and each employee's figures with estimates and measurements apart", async () => {
    renderApp("/people");
    await signIn("pm");
    const attendance = await screen.findByRole("table", { name: /Today's attendance/ });
    expect(await within(attendance).findByText("Rumbidzai Nyathi")).toBeInTheDocument();
    const perf = await screen.findByRole("table", { name: /Employee performance/ });
    const row = (await within(perf).findByText("Tinashe Dube")).closest("tr") as HTMLElement;
    expect(row).toHaveTextContent(/552\s?t \(230 cycles\)/);
    expect(row).toHaveTextContent(/520\s?t/);
  });
});

describe("Settings (PM: permissions and operating rules)", () => {
  it("saves operating rules and refuses to let supervisors issue fuel", async () => {
    renderApp("/settings");
    const user = await signIn("pm");
    const rules = await screen.findByRole("form", { name: "Operating rules" });
    const pause = within(rules).getByLabelText("A pause longer than this counts as a delay (min)");
    await user.clear(pause);
    await user.type(pause, "45");
    await user.click(within(rules).getByRole("button", { name: "Save operating rules" }));
    await waitFor(() => expect(mockApi.runtime.db().settings.operating_rules.pause_delay_after_min).toBe(45));

    await user.click(await screen.findByText("Section Supervisor"));
    const sup = await screen.findByRole("form", { name: "Permissions: Section Supervisor" });
    const fuel = within(sup).getByLabelText(/Record fuel deliveries and issues/);
    expect(fuel).toBeDisabled(); // SCP-10, locked
    await user.click(within(sup).getByLabelText(/Close a section's shift/));
    await user.click(within(sup).getByRole("button", { name: "Save Section Supervisor permissions" }));
    await waitFor(() => expect(mockApi.runtime.db().settings.role_permissions.supervisor).not.toContain("shift.close"));
  });
});

describe("Resolving problem reports", () => {
  it("lets the PM resolve a breakdown with what was done", async () => {
    renderApp("/project-control");
    const user = await signIn("pm");
    const list = await screen.findByRole("list", { name: "Problem reports" });
    await user.click(await within(list).findByRole("button", { name: /Resolve: TT 02 rear left tyre flat/ }));
    await user.type(within(list).getByLabelText("What was done to fix it?"), "Tyre replaced at the workshop");
    await user.click(within(list).getByRole("button", { name: "Mark resolved" }));
    expect(await within(list).findByText(/Resolved by Tatenda Moyo/)).toBeInTheDocument();
  });
});

describe("Accounts (ADD-22)", () => {
  it("lets the PM edit a position, suspend and delete an account, with a confirmation each time", async () => {
    renderApp("/people");
    const user = await signIn("pm");
    const list = await screen.findByRole("table", { name: "Accounts" });
    const row = () => within(list).findByRole("row", { name: "Tinashe Dube, Employee" });

    // The actions sit in the row; each opens a centred dialog (not a side panel).
    await user.click(within(await row()).getByRole("button", { name: "Edit Tinashe Dube" }));
    const editor = await screen.findByRole("form", { name: "Edit Tinashe Dube" });
    expect(screen.getByRole("dialog", { name: "Edit Tinashe Dube" })).toBeInTheDocument();
    await user.clear(within(editor).getByLabelText("Job (e.g. Tipper driver, Excavator operator)"));
    await user.type(within(editor).getByLabelText("Job (e.g. Tipper driver, Excavator operator)"), "Loader operator");
    await user.click(within(editor).getByRole("button", { name: "Save changes" }));
    const person = () => mockApi.runtime.db().people.find((p) => p.id === "usr_tinashe");
    await waitFor(() => expect(person()?.job).toBe("Loader operator"));

    await user.click(within(await row()).getByRole("button", { name: "Suspend Tinashe Dube" }));
    const confirm = await screen.findByRole("dialog", { name: "Suspend Tinashe Dube?" });
    await user.click(within(confirm).getByRole("button", { name: "Suspend" }));
    await waitFor(() => expect(person()?.active).toBe(false));

    await user.click(within(await row()).getByRole("button", { name: "Delete Tinashe Dube" }));
    const del = await screen.findByRole("dialog", { name: "Delete Tinashe Dube?" });
    await user.click(within(del).getByRole("button", { name: "Delete account" }));
    await waitFor(() => expect(person()?.deleted).toBe(true));
    await waitFor(() => expect(within(list).queryByText("Tinashe Dube")).not.toBeInTheDocument());
  });
});

describe("Corrections and handovers in Project control (ADD-09, ADD-20)", () => {
  it("accepts another person's correction with a note, and lists closed shifts", async () => {
    renderApp("/corrections/cor_ex01_start");
    const user = await signIn("pm");
    const card = await screen.findByRole("listitem", { name: "EX 01 · Work started: Time" });
    await user.click(within(card).getByRole("button", { name: "Accept" }));
    const dialog = await screen.findByRole("dialog", { name: "Accept this correction" });
    await user.type(within(dialog).getByLabelText("What did you check?"), "Gate log shows 08:05.");
    await user.click(within(dialog).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(mockApi.runtime.db().corrections.find((c) => c.id === "cor_ex01_start")).toMatchObject({ decision: "accepted", decided_by_name: "Tatenda Moyo" }));
    expect(screen.getByRole("heading", { name: "Closed shifts and handovers" })).toBeInTheDocument();
  });
});

describe("Costs, gold sold and the period report (addons.md Phase 4)", () => {
  it("records a cost and shows the profit and loss with what is not included", async () => {
    renderApp("/cash");
    const user = await signIn("pm");
    const form = await screen.findByRole("form", { name: "Record a cost" });
    await user.type(within(form).getByLabelText("Amount"), "35.00");
    await user.type(within(form).getByLabelText("What it was"), "Padlocks for the store");
    await user.click(within(form).getByRole("button", { name: "Record cost" }));
    await waitFor(() => expect(mockApi.runtime.db().costEntries.at(-1)).toMatchObject({ description: "Padlocks for the store", category: "running" }));

    renderApp("/reports?period=week");
    const pnl = await screen.findByRole("region", { name: "Profit and loss" });
    expect(within(pnl).getByText(/Income: gold sold/)).toBeInTheDocument();
    expect(within(pnl).getByRole("list", { name: "Not included" })).toHaveTextContent("camera never counts gold");
    expect(screen.getByRole("button", { name: "Print / save as PDF" })).toBeInTheDocument();
  });
});
