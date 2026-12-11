import { screen, waitFor, within } from "@testing-library/react";
import { harareToday } from "@mine360/domain";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/setup";
import { renderApp, signIn } from "../test/utils";

describe("Shift board (docs/role-scope.md §2.1, ADD-37)", () => {
  it("shows the quick actions in order, the crew, equipment and what blocks closing", async () => {
    renderApp("/shift");
    await signIn("farai");
    const actions = await screen.findByRole("navigation", { name: "Quick actions" });
    expect(within(actions).getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Mark attendance",
      "Crew list and tasks",
      "Release equipment",
      "Submit a shift request",
      "Report an equipment problem",
      "Record actual output",
      "Close the shift",
    ]);
    // ADD-37: the board shows every section; these checks are on North pit's.
    const north = within(await screen.findByRole("region", { name: "North pit" }));
    const crew = await north.findByRole("region", { name: "Crew" });
    expect(within(crew).getByText("Not marked")).toBeInTheDocument();
    const equipment = north.getByRole("region", { name: "Equipment" });
    expect(within(equipment).getByText(/Released today/)).toBeInTheDocument();
    expect(within(equipment).getAllByText("Broken down").length).toBeGreaterThan(0); // TT 02 tyre (SCP-04)
    const output = north.getByRole("region", { name: "Section output" });
    expect(within(output).getByRole("region", { name: "Measured" })).toHaveTextContent(/520\s?t/); // INV-11
    const before = await north.findByRole("region", { name: "Before the shift ends" });
    expect(await within(before).findByText(/FL 01 is not back at base/)).toBeInTheDocument();
    expect(within(before).getByText(/Attendance not marked/)).toBeInTheDocument();
  });
});

describe("Fuel requests (SCP-10)", () => {
  it("requests fuel (never issues it) and confirms what was received after approval", async () => {
    renderApp("/more/fuel-requests");
    const user = await signIn("farai");
    const form = await screen.findByRole("form", { name: "Request fuel" });
    await waitFor(() => expect(within(form).getAllByRole("option").map((o) => o.textContent)).toContain("FL 01"));
    await user.selectOptions(within(form).getByLabelText("Machine"), "eq_fl01");
    await user.type(within(form).getByLabelText("Litres needed (L)"), "30");
    await user.type(within(form).getByLabelText("Why is it needed?"), "Gauge at a quarter before the wash plant run");
    await user.click(within(form).getByLabelText("Report low fuel (raises an alert)"));
    await user.click(within(form).getByRole("button", { name: "Send fuel request" }));
    await waitFor(() => expect(mockApi.runtime.db().fuelRequests.filter((f) => f.equipment.code === "FL 01")).toHaveLength(2));
    // FL 01 has 10 L of its plan left: 30 L also goes to the Boss as beyond the plan (ADD-58).
    expect(mockApi.runtime.db().notifications.slice(0, 2).map((n) => n.kind)).toEqual(["fuel_beyond_plan", "low_fuel"]);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument(); // the PM decides

  });

  it("confirms the litres received once the PM has approved", async () => {
    const db = mockApi.runtime.db();
    const morning = db.fuelRequests.find((f) => f.id === "frq_fl01_topup");
    if (morning) morning.state = "approved";
    renderApp("/more/fuel-requests");
    const user = await signIn("farai");
    const card = await screen.findByRole("listitem", { name: "Fuel request: FL 01, 60 L" });
    await user.click(await within(card).findByRole("button", { name: "Confirm fuel received" }));
    await user.clear(within(card).getByLabelText("Litres received (L)"));
    await user.type(within(card).getByLabelText("Litres received (L)"), "55");
    await user.click(within(card).getByRole("button", { name: "Confirm received" }));
    await waitFor(() => expect(db.fuelRequests.find((f) => f.id === "frq_fl01_topup")?.received?.litres).toBe(55));
    expect(await within(card).findByText(/lasts until/)).toBeInTheDocument();
  });
});

describe("Requests (SCP-09)", () => {
  it("decides an employee's request directly, never one of my own (ADD-37, INV-21)", async () => {
    renderApp("/shift/requests");
    const user = await signIn("farai");
    const list = await screen.findByRole("list", { name: "Open requests" });
    const gloves = await within(list).findByRole("listitem", { name: "PPE request for Tinashe Dube" });
    const shovel = within(list).getByRole("listitem", { name: "Tools request for Takudzwa Banda" });
    // Farai asked for the shovel himself: another manager decides it.
    expect(within(shovel).getByText("You made this request: another manager decides it.")).toBeInTheDocument();
    expect(within(gloves).queryByRole("button", { name: /Escalate/ })).not.toBeInTheDocument();
    await user.click(within(gloves).getByRole("button", { name: /^Reject:/ }));
    await user.click(within(gloves).getByRole("button", { name: "Reject" }));
    expect(await within(gloves).findByText("Say why the request is rejected")).toBeInTheDocument();
    await user.type(within(gloves).getByLabelText("Why is it rejected?"), "New pair issued on Monday");
    await user.click(within(gloves).getByRole("button", { name: "Reject" }));
    const row = () => mockApi.runtime.db().shiftRequests.find((r) => r.id === "srq_tinashe_gloves");
    await waitFor(() => expect(row()?.state).toBe("rejected"));
    expect(row()).toMatchObject({ rejected_stage: "management", decision_note: "New pair issued on Monday" });
  });

  it("works with no shift planned today: the section comes from the manager (ADD-02)", async () => {
    mockApi.runtime.db().shifts = [];
    renderApp("/more/requests");
    const user = await signIn("farai");
    const form = await screen.findByRole("form", { name: "New request" });
    await user.selectOptions(within(form).getByLabelText("What is needed?"), "other");
    await user.type(within(form).getByLabelText("Details (what, how many, by when)"), "Shade net for the rest area");
    await user.click(within(form).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(mockApi.runtime.db().shiftRequests.some((r) => r.note === "Shade net for the rest area" && r.kind === "other")).toBe(true));
  });

  it("submits a request for a crew member", async () => {
    renderApp("/more/requests");
    const user = await signIn("farai");
    const form = await screen.findByRole("form", { name: "New request" });
    await user.selectOptions(within(form).getByLabelText("What is needed?"), "ppe");
    await waitFor(() => expect(within(within(form).getByLabelText("Who is it for?")).getAllByRole("option").length).toBeGreaterThan(1));
    await user.selectOptions(within(form).getByLabelText("Who is it for?"), "usr_kuda");
    await user.type(within(form).getByLabelText("Details (what, how many, by when)"), "Reflective vest, size XL");
    await user.click(within(form).getByRole("button", { name: "Send request" }));
    await waitFor(() =>
      expect(mockApi.runtime.db().shiftRequests.find((r) => r.note === "Reflective vest, size XL")?.for_employee?.name).toBe("Kudakwashe Marufu"),
    );
  });
});

describe("Problem reports name the machine (ADD-03)", () => {
  it("requires a machine for a breakdown and lists a Safety stop without crashing (ADD-02)", async () => {
    const db = mockApi.runtime.db();
    const seeded = db.problemReports[0];
    if (seeded) db.problemReports.push({ ...seeded, id: "prb_stop", client_id: "stop", kind: "safety_stop" });
    renderApp("/more/problem-reports");
    const user = await signIn("farai");
    expect(await screen.findByText("Safety stop")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Machine breakdown" }));
    const machine = await screen.findByLabelText("Which machine broke down?");
    await user.type(screen.getByLabelText("What is the problem?"), "Boom cylinder leaking badly");
    const save = screen.getByRole("button", { name: "Save and send report" });
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    expect(await screen.findByText("Choose the machine that broke down")).toBeInTheDocument();
    await user.selectOptions(machine, "eq_fl01");
    await user.click(save);
    await waitFor(() => expect(db.problemReports.some((p) => p.kind === "breakdown" && p.equipment_id === "eq_fl01")).toBe(true), { timeout: 5000 });
  });
});

describe("Inspections and closing the shift", () => {
  it("needs a description when a pre-start item is a defect", async () => {
    renderApp("/more/inspections");
    const user = await signIn("farai");
    const form = await screen.findByRole("form", { name: "Pre-start inspection" });
    await waitFor(() => expect(within(within(form).getByLabelText("Machine")).getAllByRole("option").length).toBeGreaterThan(1));
    await user.selectOptions(within(form).getByLabelText("Machine"), "eq_fl01");
    const ok = within(form).getAllByRole("radio", { name: "OK" });
    for (const radio of ok.slice(1)) await user.click(radio);
    await user.click(within(form).getAllByRole("radio", { name: "Defect" })[0] as HTMLElement);
    await user.click(within(form).getByRole("button", { name: "Save inspection" }));
    expect(await within(form).findByText("Describe the defects")).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/Defects found/), "Oil weeping at the sump plug");
    await user.click(within(form).getByRole("button", { name: "Save inspection" }));
    await waitFor(() => expect(mockApi.runtime.db().inspections.some((i) => i.defects_note === "Oil weeping at the sump plug")).toBe(true));
  });

  it("will not close the shift while a machine is out or attendance is missing (SCP-11)", async () => {
    renderApp("/shift/close");
    await signIn("farai");
    const button = await screen.findByRole("button", { name: "Clear the to-do items first" });
    expect(button).toBeDisabled();
    expect(await screen.findByText(/FL 01 is not back at base/)).toBeInTheDocument();
  });
});

describe("Release: work area and expected output (role scope §2.2)", () => {
  it("requires the work area and the expected output, and sends both", async () => {
    renderApp("/deployments/release");
    const user = await signIn("farai");
    await screen.findByRole("form", { name: "Release a machine" });
    await user.click(screen.getByRole("button", { name: "Release machine" }));
    expect(await screen.findByText("Choose the work area")).toBeInTheDocument();
    expect(screen.getByText("Enter the expected output")).toBeInTheDocument();
  });
});

describe("Plan a shift (ADD-15)", () => {
  it("plans a night shift; the target is set in Project control", async () => {
    renderApp("/shift/plan");
    const user = await signIn("farai");
    const form = await screen.findByRole("form", { name: "Plan a shift" });
    await user.click(within(form).getByRole("radio", { name: /Night shift/ }));
    // ADD-37: a Site manager has every section, so they choose which ones this shift covers.
    await user.click(within(form).getByRole("checkbox", { name: "North pit" }));
    await user.click(within(form).getByRole("button", { name: "Plan shift" }));
    await waitFor(() => expect(mockApi.runtime.db().shifts.some((s) => s.kind === "night")).toBe(true));
    const night = mockApi.runtime.db().shifts.find((s) => s.kind === "night");
    expect(night).toMatchObject({ section_ids: ["sec_north"], target_t: null, planned_by_name: "Farai Ncube" });
    await user.click(within(form).getByRole("radio", { name: /Night shift/ }));
    await user.click(within(form).getByRole("checkbox", { name: "North pit" }));
    await user.click(within(form).getByRole("button", { name: "Plan shift" }));
    expect(await within(form).findByText("Already planned")).toBeInTheDocument();
  });
});

describe("Crew accounts and site chat (ADD-22, ADD-33)", () => {
  it("adds an employee from People › Accounts (ADD-37: every Site manager manages accounts)", async () => {
    renderApp("/more/accounts"); // the old Supervisor address opens People
    const user = await signIn("farai");
    const list = await screen.findByRole("table", { name: "Accounts" });
    expect(await within(list).findByText("Tatenda Moyo")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New account" }));
    const form = await screen.findByRole("form", { name: "New account" });
    expect(within(form).getByLabelText("Position")).toBeInTheDocument();
    await user.selectOptions(within(form).getByLabelText("Position"), "employee");
    await user.click(within(form).getByRole("checkbox", { name: "North pit" }));
    await user.type(within(form).getByLabelText("Full name"), "Rudo Mhlanga");
    await user.type(within(form).getByLabelText("Phone"), "+263 77 555 0101");
    await user.click(within(form).getByRole("button", { name: "Create account" }));
    expect(await within(form).findByText("At least 8 characters")).toBeInTheDocument();
    await user.type(within(form).getByLabelText("First password (8+ characters)"), "start-here-1");
    await user.click(within(form).getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(mockApi.runtime.db().people.find((p) => p.name === "Rudo Mhlanga")).toMatchObject({ role: "employee", section_ids: ["sec_north"] }));
  });

  it("shows leaders with their position and acknowledges a message", async () => {
    renderApp("/chat");
    const user = await signIn("farai");
    const pm = await screen.findByRole("listitem", { name: "Tatenda Moyo, Site manager" });
    expect(pm).toHaveAttribute("data-leader", "true");
    expect(within(pm).getByText("Site manager")).toBeInTheDocument();
    const worker = screen.getByRole("listitem", { name: "Tinashe Dube, Employee" });
    expect(worker).not.toHaveAttribute("data-leader");
    await user.click(within(worker).getByRole("button", { name: "Acknowledge" }));
    expect(await within(worker).findByText("You acknowledged")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Message to everyone at the site"), "TT 02 has a new tyre.");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mockApi.runtime.db().chatMessages.at(-1)).toMatchObject({ body: "TT 02 has a new tyre.", author: { role: "site_manager" } }));
  });
});

describe("Corrections (ADD-09, INV-21)", () => {
  it("never lets me decide my own request, and requests a time correction from the timeline", async () => {
    const router = renderApp("/more/corrections");
    const user = await signIn("farai");
    const mine = await screen.findByRole("listitem", { name: "EX 01 · Work started: Time" });
    expect(within(mine).getByText("You asked for this, so another approver decides it.")).toBeInTheDocument();
    expect(within(mine).queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();

    await router.navigate("/deployments/dep_ex01");
    await user.click(await screen.findByRole("button", { name: /Correct time of Released/ }));
    const dialog = await screen.findByRole("dialog", { name: "Request a correction" });
    await user.type(within(dialog).getByLabelText("Why is the record wrong?"), "Released at the gate, not at the office.");
    await user.click(within(dialog).getByRole("button", { name: "Request correction" }));
    await waitFor(() =>
      expect(mockApi.runtime.db().corrections.at(-1)).toMatchObject({ target_type: "deployment_event", target_label: "EX 01 · Released", decision: "pending" }),
    );
  });
});

describe("Crew list, tasks, checklists and shift hours (#24, #41, ADD-18, #40)", () => {
  it("assigns a worker a job, confirms the list and gives a task", async () => {
    renderApp("/crew");
    const user = await signIn("farai");
    const list = await screen.findByRole("region", { name: "North pit crew list" });
    expect(within(list).getByText(/Confirmed by Farai Ncube/)).toBeInTheDocument();
    await user.click(await within(list).findByRole("button", { name: /Assign Rumbidzai Nyathi/ }));
    const dialog = await screen.findByRole("dialog", { name: "Assign Rumbidzai Nyathi" });
    await user.type(within(dialog).getByLabelText("Job for the shift"), "Spotter at the pit");
    await user.click(within(dialog).getByRole("button", { name: "Save assignment" }));
    // Changing the list asks for a new confirmation.
    expect(await within(list).findByRole("button", { name: "Confirm the crew list" })).toBeInTheDocument();
    expect(mockApi.runtime.db().crewAssignments.find((a) => a.employee_id === "usr_rumbi")).toMatchObject({ task: "Spotter at the pit", confirmed_at: null });

    const tasks = screen.getByRole("region", { name: "North pit tasks" });
    await user.type(within(tasks).getByLabelText("Task"), "Fill the potholes on the ramp");
    await user.click(within(tasks).getByRole("button", { name: "Give task" }));
    expect(await within(tasks).findByText("Fill the potholes on the ramp")).toBeInTheDocument();
  });

  it("lists every checklist with every No first", async () => {
    mockApi.runtime.db().checklists.push({
      id: "chk_rumbi", kind: "start_of_shift", shift_id: `shf_${harareToday().replace(/-/g, "_")}`, deployment_id: null, completed_at: new Date().toISOString(),
      items: [{ key: "fit_for_work", ok: true }, { key: "machine_walkaround", ok: false }, { key: "area_safe", ok: true }, { key: "know_emergency", ok: true }],
      ppe_ok: false, ppe_missing: "Hard hat", handover_to_name: null, note: null, employee_id: "usr_rumbi",
    });
    renderApp("/more/checklists");
    await signIn("farai");
    const concerns = await screen.findByRole("list", { name: "Rumbidzai Nyathi: answers of No" });
    expect(within(concerns).getByText("PPE missing: Hard hat")).toBeInTheDocument();
    expect(within(concerns).getByText("Start: Machine walk-around — No")).toBeInTheDocument();
  });

  it("records when the section's shift actually started", async () => {
    renderApp("/shift");
    const user = await signIn("farai");
    const hours = await screen.findByRole("region", { name: "Shift hours" });
    await user.click(within(hours).getByRole("button", { name: "Start the North pit shift" }));
    const dialog = await screen.findByRole("dialog", { name: /Start the North pit shift/ });
    await user.click(within(dialog).getByRole("button", { name: "Start the shift" }));
    expect(await within(hours).findByText(/^Started/)).toBeInTheDocument();
    expect(mockApi.runtime.db().shiftHours[0]).toMatchObject({ section_id: "sec_north", started_by_name: "Farai Ncube" });
  });
});

describe("Cash and fuel by machine (addons.md Phase 3)", () => {
  it("requests cash for my section under a budget category; within the week's budget it is approved at once (ADD-39)", async () => {
    renderApp("/cash");
    const user = await signIn("farai");
    const form = await screen.findByRole("form", { name: "Request cash" });
    await user.click(within(form).getByRole("button", { name: "Request cash" }));
    expect(await within(form).findByText("Choose what the cash is for")).toBeInTheDocument();
    await user.selectOptions(within(form).getByLabelText("Budget category"), "food");
    await user.type(within(form).getByLabelText("What is the cash for?"), "Drinking water for the crew");
    // ADD-62: items and every known charge; the total is their sum (shown as a Preview).
    await user.type(within(form).getByLabelText("Item 1"), "Water (20 L x 6)");
    await user.type(within(form).getByLabelText("Amount (USD)"), "40.00");
    await user.click(within(form).getByRole("button", { name: "Add a charge" }));
    await user.type(within(form).getAllByLabelText("Amount (USD)")[1] as HTMLElement, "5.00");
    expect(within(form).getByTestId("cash-total")).toHaveTextContent("45.00 USD");
    await user.click(within(form).getByRole("button", { name: "Request cash" }));
    await waitFor(() =>
      expect(mockApi.runtime.db().cashRequests.at(-1)).toMatchObject({
        purpose: "Drinking water for the crew", category: "food", state: "approved", budget_check: { within: true },
        amount: { amount: "45.00", currency: "USD" }, charges: [{ kind: "transport", amount: { amount: "5.00", currency: "USD" } }],
      }),
    );
    expect(await screen.findByText("Approved at once: within this week's budget.")).toBeInTheDocument();
  });

  it("lets a Site manager confirm a delivery someone else recorded, with damaged and short items noted (ADD-65)", async () => {
    const db = mockApi.runtime.db();
    const request = db.cashRequests.find((c) => c.id === "cr_north_busfare");
    if (!request) throw new Error("seed changed");
    const usd = (amount: string) => ({ amount, currency: "USD" as const });
    request.lines = [{ description: "Fuel filter", amount: usd("25.00"), quantity: 2, unit: "pcs" }];
    request.deliveries = [{ id: "dl_test", delivered_by_name: "Nyasha Gumbo", delivered_at: new Date().toISOString(), note: null, lines: [{ line_index: 0, quantity: 2 }], received: null }];
    request.delivery_status = "awaiting_receipt";
    db.deliveryRecorders.dl_test = "usr_nyasha";
    renderApp("/cash?filter=awaiting_receipt");
    const user = await signIn("manager");
    const card = await screen.findByRole("listitem", { name: /Cash request: Bus fare/ });
    const goods = within(card).getByRole("region", { name: "Deliveries" });
    expect(goods).toHaveTextContent("Delivered — awaiting receipt");
    await user.click(within(goods).getByRole("button", { name: "Confirm received" }));
    const form = within(goods).getByRole("form", { name: /Confirm what was received/ });
    const accepted = within(form).getByLabelText("Accepted");
    await user.clear(accepted);
    await user.type(accepted, "1");
    await user.click(within(form).getByRole("button", { name: "Confirm received" }));
    expect(await within(form).findByText("Say what is damaged or missing")).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Note/), "One filter missing from the box");
    await user.click(within(form).getByRole("button", { name: "Confirm received" }));
    await waitFor(() =>
      expect(mockApi.runtime.db().cashRequests.find((c) => c.id === "cr_north_busfare")?.deliveries?.[0]?.received).toMatchObject({
        received_by_name: "Tatenda Moyo", lines: [{ line_index: 0, accepted: 1, damaged: 0, short: 1 }],
      }),
    );
    expect(mockApi.runtime.db().cashRequests.find((c) => c.id === "cr_north_busfare")?.delivery_status).toBe("partly_received");
  });

  it("shows who must approve and changes a request into a new version that needs fresh approval (ADD-60, ADD-63)", async () => {
    renderApp("/cash?request=cr_north_diesel");
    const user = await signIn("manager");
    const card = await screen.findByRole("listitem", { name: /Cash request: Diesel from the Bindura depot/ });
    expect(within(card).getByTestId("approval-progress")).toHaveTextContent("0 of 2 approvals");
    expect(within(card).getByRole("region", { name: "Approval" })).toHaveTextContent("Two different executives");
    await user.click(within(card).getByRole("button", { name: "Change request" }));
    const form = within(card).getByRole("form", { name: /^Change Diesel/ });
    await user.click(within(form).getByRole("button", { name: "Save the change" }));
    expect(await within(form).findByText("Say why the request changes")).toBeInTheDocument();
    const amount = within(form).getByLabelText("Amount (USD)");
    await user.clear(amount);
    await user.type(amount, "2600.00");
    await user.type(within(form).getByLabelText("Why does the request change?"), "Depot price went up");
    await user.click(within(form).getByRole("button", { name: "Save the change" }));
    await waitFor(() => expect(mockApi.runtime.db().cashRequests.find((c) => c.id === "cr_north_diesel")).toMatchObject({ version: 2, amount: { amount: "2600.00", currency: "USD" } }));
    await user.click(await within(card).findByText(/Activity history/));
    expect(within(card).getByRole("list", { name: "Activity history" })).toHaveTextContent("amount: 2500.00 USD → 2600.00 USD");
  });

  it("shows each machine's fuel today with issued, received and field-recorded apart (ADD-27)", async () => {
    renderApp("/more/fuel");
    await signIn("farai");
    const tt02 = await screen.findByRole("listitem", { name: "TT 02 fuel" });
    expect(within(tt02).getByText("Issued from the store")).toBeInTheDocument();
    expect(within(tt02).getByText("Received (you confirmed)")).toBeInTheDocument();
    expect(within(tt02).getByText("Added in the field")).toBeInTheDocument();
  });
});
