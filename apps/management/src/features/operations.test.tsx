import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../test/setup";
import { MOCK_API, renderApp, revoke, setOnline, signIn } from "../test/utils";

const rowOf = (el: HTMLElement) => el.closest("tr") as HTMLElement;

describe("Cameras", () => {
  it("shows each camera's health, last frame, machine and the Simulated badge", async () => {
    renderApp("/cameras");
    await signIn("manager");
    const ex02 = await screen.findByRole("region", { name: "EX 02 scoop camera" });
    expect(within(ex02).getByText("Stale")).toBeInTheDocument();
    expect(within(ex02).getByText("EX 02")).toBeInTheDocument();
    expect(within(ex02).getByText("Simulated – pilot pending")).toBeInTheDocument();
    const gate = screen.getByRole("region", { name: "Base gate camera" });
    expect(within(gate).getByText("OK")).toBeInTheDocument();
    expect(within(gate).getByText(/Not assigned/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Stockpile exit camera" })).getByText("Offline")).toBeInTheDocument();
  });

  it("suspends operator-delay alerts while a camera is offline or stale (INV-14)", async () => {
    renderApp("/cameras");
    await signIn("manager");
    const banner = await screen.findByRole("alert", { name: "Camera problem" });
    expect(banner).toHaveTextContent("operator-delay alerts are suspended");
    expect(banner).toHaveTextContent("EX 02 scoop camera — stale");
    expect(banner).toHaveTextContent("Stockpile exit camera — offline");
    expect(banner).not.toHaveTextContent("Base gate camera");
  });

  it("shows no camera-problem banner when every camera is healthy", async () => {
    server.use(
      http.get(`${MOCK_API}/cameras`, () =>
        HttpResponse.json({
          items: [{ id: "cam_gate", name: "Base gate camera", purpose: "base_exit", assigned_equipment_code: null, health: "ok", last_frame_at: new Date().toISOString(), simulated: true }],
          next_cursor: null,
          limit_applied: 200,
        }),
      ),
    );
    renderApp("/cameras");
    await signIn("manager");
    await screen.findByRole("region", { name: "Base gate camera" });
    expect(screen.queryByRole("alert", { name: "Camera problem" })).not.toBeInTheDocument();
  });

  it("requires a machine before accepting an unidentified departure, then accepts it", async () => {
    renderApp("/cameras?focus=review");
    const user = await signIn("manager");
    const item = await screen.findByRole("form", { name: /^Review: Departure at/ });
    expect(item).toHaveTextContent("58 %");
    await user.click(within(item).getByRole("button", { name: "Accept" }));
    expect(await within(item).findByText("Choose the machine before accepting")).toBeInTheDocument();

    await user.selectOptions(within(item).getByLabelText("Machine"), "TT 03");
    await user.click(within(item).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: /^Review: Departure at/ })).not.toBeInTheDocument());
    // The gate departure at 07:06 is the oldest observation of the day: load every page.
    for (let more = await screen.findByRole("button", { name: "Load older observations" }); more; ) {
      await user.click(more);
      await waitFor(() => expect(screen.queryByRole("button", { name: "Loading…" })).not.toBeInTheDocument());
      more = screen.queryByRole("button", { name: "Load older observations" }) as HTMLElement;
    }
    await user.type(screen.getByLabelText("Search observations"), "TT 03");
    const table = screen.getByRole("table", { name: "Camera observations" });
    const row = rowOf(await within(table).findByText("TT 03"));
    expect(within(row).getByText("Accepted")).toBeInTheDocument();
    expect(within(row).getByText("Departure")).toBeInTheDocument();
  });

  it("shows a failed review as Not saved and retries with the same Idempotency-Key (INV-09, INV-23)", async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${MOCK_API}/cv/observations/:id/review`, ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        if (keys.length === 1) {
          return HttpResponse.json({ type: "about:blank", title: "Server error", status: 503, code: "UNAVAILABLE", detail: "Try again" }, { status: 503 });
        }
        return undefined; // fall through to the mock API
      }),
    );
    renderApp("/cameras");
    const user = await signIn("manager");
    const item = (await screen.findAllByRole("form", { name: /^Review: Scoop cycle/ }))[0] as HTMLElement;
    await user.click(within(item).getByRole("button", { name: "Reject" }));
    expect(await within(item).findByText("Not saved")).toBeInTheDocument();
    await user.click(within(item).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it("disables review decisions offline with 'Needs connection' (INV-23)", async () => {
    renderApp("/cameras");
    await signIn("manager");
    const item = await screen.findByRole("form", { name: /^Review: Departure at/ });
    setOnline(false);
    const buttons = within(item).getAllByRole("button", { name: "Needs connection" });
    expect(buttons).toHaveLength(2);
    buttons.forEach((b) => expect(b).toBeDisabled());
    setOnline(true);
  });

  it("lets a role without camera.review see the queue but not decide (INV-20) and marks calibration as Roadmap", async () => {
    revoke("site_manager", "camera.review");
    renderApp("/cameras");
    await signIn("manager");
    const item = await screen.findByRole("form", { name: /^Review: Departure at/ });
    expect(within(item).queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
    expect(within(item).getByText("Waiting for a Site manager to review.")).toBeInTheDocument();
    expect(screen.getByText("Camera calibration · Roadmap")).toBeInTheDocument();
  });

  it("filters the observations table by status", async () => {
    renderApp("/cameras");
    const user = await signIn("manager");
    const table = await screen.findByRole("table", { name: "Camera observations" });
    await user.selectOptions(screen.getByLabelText("Status"), "rejected");
    await waitFor(() => expect(within(table).getAllByText("Rejected").length).toBe(4));
    expect(within(table).queryByText("Accepted")).not.toBeInTheDocument();
  });
});

describe("Fuel", () => {
  it("shows tanks with the book balance and the last count as separate figures", async () => {
    renderApp("/fuel");
    await signIn("manager");
    const main = await screen.findByRole("region", { name: "Main diesel tank" });
    expect(main).toHaveTextContent(/Book balance \(ledger\)\s*7.?625\sL/);
    expect(main).toHaveTextContent(/Last count \(dip\):\s*7.?965\sL/);
    expect(within(screen.getByRole("region", { name: "Mobile bowser" })).getByText(/Never counted/)).toBeInTheDocument();
  });

  it("requires the machine for an issue and adds it to the ledger", async () => {
    renderApp("/fuel/ledger");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Record issue" }));
    const form = await screen.findByRole("form", { name: "Record a fuel issue" });
    await user.type(within(form).getByLabelText("Litres issued (L)"), "50");
    await user.type(within(form).getByLabelText(/Issue slip number/), "Issue slip 1099");
    await user.click(within(form).getByRole("button", { name: "Save issue" }));
    expect(await within(form).findByText("Choose the machine that received the fuel")).toBeInTheDocument();

    // WP 01 has 60 L planned today and none issued yet (ADD-58: issues stay within the plan).
    await user.selectOptions(within(form).getByLabelText("Machine receiving the fuel"), "WP 01");
    await user.click(within(form).getByRole("button", { name: "Save issue" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Record a fuel issue" })).not.toBeInTheDocument());
    const ledger = screen.getByRole("table", { name: "Fuel movements ledger" });
    const row = rowOf(await within(ledger).findByText("Issue slip 1099"));
    expect(row).toHaveTextContent(/−50\sL/);
    expect(within(row).getByText("WP 01")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("region", { name: "Main diesel tank" })).toHaveTextContent(/7.?575\sL/));
  });

  it("maps a server refusal back onto the litres field", async () => {
    renderApp("/fuel/ledger");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Record issue" }));
    const form = await screen.findByRole("form", { name: "Record a fuel issue" });
    await user.selectOptions(within(form).getByLabelText(/From tank/), "Mobile bowser");
    await user.selectOptions(within(form).getByLabelText("Machine receiving the fuel"), "EX 01");
    server.use(
      http.post(`${MOCK_API}/fuel/movements`, () =>
        HttpResponse.json(
          { type: "about:blank", title: "Validation error", status: 422, code: "VALIDATION_ERROR", detail: "Check the litres.", errors: [{ field: "litres", message: "Tank is locked for a count" }] },
          { status: 422 },
        ),
      ),
    );
    await user.type(within(form).getByLabelText("Litres issued (L)"), "20");
    await user.click(within(form).getByRole("button", { name: "Save issue" }));
    expect(await within(form).findByText("Tank is locked for a count")).toBeInTheDocument();
  });

  it("records a dip count; the difference appears as a count adjustment", async () => {
    renderApp("/fuel/ledger");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Record count" }));
    const form = await screen.findByRole("form", { name: "Record a dip count" });
    await user.type(within(form).getByLabelText("Litres counted (L)"), "7400");
    await user.click(within(form).getByRole("button", { name: "Save count" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Record a dip count" })).not.toBeInTheDocument());
    const ledger = screen.getByRole("table", { name: "Fuel movements ledger" });
    const row = rowOf(await within(ledger).findByText(/Count 7400 L vs book 7625 L/));
    expect(row).toHaveTextContent(/−225\sL/);
    expect(within(row).getByText("Count adjustment")).toBeInTheDocument();
  });

  it("hides fuel recording from a role without fuel.issue and fuel.count (INV-20)", async () => {
    revoke("site_manager", "fuel.issue", "fuel.count");
    renderApp("/fuel/ledger");
    await signIn("manager");
    await screen.findByRole("region", { name: "Main diesel tank" });
    expect(screen.queryByRole("button", { name: "Record issue" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record count" })).not.toBeInTheDocument();
  });

  it("keeps issued, field-recorded, estimated and sensor as separate columns and highlights variances (INV-18)", async () => {
    renderApp("/fuel/reconciliation");
    await signIn("manager");
    const table = await screen.findByRole("table", { name: "Fuel reconciliation" });
    const headers = within(table).getAllByRole("columnheader").map((h) => h.textContent ?? "");
    expect(headers).toEqual(expect.arrayContaining(["Issued (L)", "Field-recorded (L)", "Sensor (L)"]));
    expect(headers.some((h) => h.startsWith("Estimated (L)") && h.includes("Expected"))).toBe(true);
    const flagged = await within(table).findAllByText("Check variance");
    const row = rowOf(flagged[0] as HTMLElement);
    expect(row).toHaveAttribute("data-tone", "warning");
    expect(within(row).getByText("No sensor fitted")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/need(s)? a check/);
  });
});

describe("Production", () => {
  it("shows each stage separately with the fed → processed gap needing explanation (INV-16)", async () => {
    renderApp("/production/funnel");
    await signIn("manager");
    const funnel = await screen.findByRole("list", { name: "Material stages in order" });
    const stage = (name: string) => within(funnel).getByText(name).closest("li") as HTMLElement;
    expect(stage("Stockpiled")).toHaveTextContent(/520\st/);
    // ADD-45: loading to tippers is its own stage; not recorded here, so it shows as such (INV-10).
    expect(stage("Loaded to tippers")).toHaveTextContent(/Not recorded/);
    expect(stage("Fed to the plant")).toHaveTextContent(/520\st/);
    expect(stage("Processed")).toHaveTextContent(/500\st/);
    expect(stage("Gold recovered")).toHaveTextContent(/36\sg/);
    const gap = funnel.querySelector('[data-gap="less"]') as HTMLElement;
    expect(gap).toHaveTextContent(/20\st less processed than fed to the plant — needs explanation/);
    expect(funnel.querySelectorAll('[data-gap="none"]')).toHaveLength(1); // stockpiled → fed
    expect(funnel.querySelectorAll('[data-gap="unknown"]')).toHaveLength(2); // around the unrecorded loading
    expect(document.body.textContent).not.toMatch(/camera (count|estimate)s? (of )?gold/i);
  });

  it("states the cost per processed tonne with the included cost categories", async () => {
    renderApp("/production/funnel");
    await signIn("manager");
    const card = await screen.findByRole("region", { name: "Cost per processed tonne" });
    const included = await within(card).findByRole("list", { name: "Included costs" });
    expect(included).toHaveTextContent("Cash spend: verified receipts");
    expect(included).toHaveTextContent("Diesel issued");
    expect(card).toHaveTextContent(/per t/);
    expect(card).toHaveTextContent(/500\st/);
  });

  it("lists records with method and confirmer, and adds a new stage record", async () => {
    renderApp("/production/funnel");
    const user = await signIn("manager");
    const table = await screen.findByRole("table", { name: "Material records" });
    const processed = rowOf(await within(table).findByText("Plant throughput meter"));
    expect(within(processed).getByText("Tatenda Moyo")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add record" }));
    const form = await screen.findByRole("form", { name: "Add a material record" });
    await user.selectOptions(within(form).getByLabelText("Stage"), "Gold recovered");
    expect(within(form).getByLabelText("Quantity (g)")).toBeInTheDocument();
    expect(within(within(form).getByLabelText("Unit")).getAllByRole("option").map((o) => o.textContent)).toEqual(["g"]);
    await user.type(within(form).getByLabelText("Quantity (g)"), "2.5");
    await user.type(within(form).getByLabelText("How it was measured"), "Smelt house scale (clean-up)");
    await user.click(within(form).getByRole("button", { name: "Save record" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Add a material record" })).not.toBeInTheDocument());
    const row = rowOf(await within(table).findByText("Smelt house scale (clean-up)"));
    expect(row).toHaveTextContent(/2\.5\sg/);
    expect(within(row).getByText("Tatenda Moyo")).toBeInTheDocument();
  });

  it("hides the add form from a role without production.record (INV-20)", async () => {
    revoke("site_manager", "production.record");
    renderApp("/production/funnel");
    await signIn("manager");
    await screen.findByRole("table", { name: "Material records" });
    expect(screen.queryByRole("button", { name: "Add record" })).not.toBeInTheDocument();
  });
});
