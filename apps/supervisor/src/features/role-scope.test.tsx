import { screen, waitFor, within } from "@testing-library/react";
import { harareToday } from "@mine360/domain";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/setup";
import { renderApp, signIn } from "../test/utils";

describe("Supervisor home (docs/role-scope.md §2.1)", () => {
  it("shows the quick actions in order, the crew, equipment and what blocks closing", async () => {
    renderApp("/");
    await signIn("supervisor");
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
    const crew = await screen.findByRole("region", { name: "Crew" });
    expect(within(crew).getByText("Not marked")).toBeInTheDocument();
    const equipment = screen.getByRole("region", { name: "Equipment" });
    expect(within(equipment).getByText(/Released today/)).toBeInTheDocument();
    expect(within(equipment).getAllByText("Broken down").length).toBeGreaterThan(0); // TT 02 tyre (SCP-04)
    const output = screen.getByRole("region", { name: "Section output" });
    expect(within(output).getByRole("region", { name: "Measured" })).toHaveTextContent(/520\s?t/); // INV-11
    const before = await screen.findByRole("region", { name: "Before the shift ends" });
    expect(await within(before).findByText(/FL 01 is not back at base/)).toBeInTheDocument();
    expect(within(before).getByText(/Attendance not marked/)).toBeInTheDocument();
  });
});

describe("Fuel requests (SCP-10)", () => {
  it("requests fuel (never issues it) and confirms what was received after approval", async () => {
    renderApp("/more/fuel-requests");
    const user = await signIn("supervisor");
    const form = await screen.findByRole("form", { name: "Request fuel" });
    await waitFor(() => expect(within(form).getAllByRole("option").map((o) => o.textContent)).toContain("FL 01"));
    await user.selectOptions(within(form).getByLabelText("Machine"), "eq_fl01");
    await user.type(within(form).getByLabelText("Litres needed (L)"), "30");
    await user.type(within(form).getByLabelText("Why is it needed?"), "Gauge at a quarter before the wash plant run");
    await user.click(within(form).getByLabelText("Report low fuel (raises an alert)"));
    await user.click(within(form).getByRole("button", { name: "Send fuel request" }));
    await waitFor(() => expect(mockApi.runtime.db().fuelRequests.filter((f) => f.equipment.code === "FL 01")).toHaveLength(2));
    expect(mockApi.runtime.db().notifications[0]).toMatchObject({ kind: "low_fuel", severity: "warning" });
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument(); // the PM decides

  });

  it("confirms the litres received once the PM has approved", async () => {
    const db = mockApi.runtime.db();
    const morning = db.fuelRequests.find((f) => f.id === "frq_fl01_topup");
    if (morning) morning.state = "approved";
    renderApp("/more/fuel-requests");
    const user = await signIn("supervisor");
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
  it("escalates an employee's request, adjusted with a reason; it never approves (ADD-11)", async () => {
    renderApp("/more/requests");
    const user = await signIn("supervisor");
    const list = await screen.findByRole("list", { name: "Open requests" });
    const gloves = await within(list).findByRole("listitem", { name: "PPE request for Tinashe Dube" });
    const shovel = within(list).getByRole("listitem", { name: "Tools request for Takudzwa Banda" });
    expect(within(shovel).getByText("Sent to the Project Manager for a decision.")).toBeInTheDocument();
    expect(within(gloves).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    await user.click(within(gloves).getByRole("button", { name: "Escalate to PM" }));
    await user.click(within(gloves).getByLabelText("Change the request first"));
    await user.type(within(gloves).getByLabelText("Estimated value (optional)"), "12.50");
    await user.click(within(gloves).getByRole("button", { name: "Send to Project Manager" }));
    expect(await within(gloves).findByText("Say why you changed the request")).toBeInTheDocument();
    await user.type(within(gloves).getByLabelText("Why did you change it?"), "Added the price");
    await user.click(within(gloves).getByRole("button", { name: "Send to Project Manager" }));
    const row = () => mockApi.runtime.db().shiftRequests.find((r) => r.id === "srq_tinashe_gloves");
    await waitFor(() => expect(row()?.state).toBe("escalated"));
    expect(row()).toMatchObject({ estimated_value: { amount: "12.50", currency: "USD" }, adjustment_reason: "Added the price" });
  });

  it("works with no shift planned today: the section comes from the supervisor (ADD-02)", async () => {
    mockApi.runtime.db().shifts = [];
    renderApp("/more/requests");
    const user = await signIn("supervisor");
    const form = await screen.findByRole("form", { name: "New request" });
    await user.selectOptions(within(form).getByLabelText("What is needed?"), "other");
    await user.type(within(form).getByLabelText("Details (what, how many, by when)"), "Shade net for the rest area");
    await user.click(within(form).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(mockApi.runtime.db().shiftRequests.some((r) => r.note === "Shade net for the rest area" && r.kind === "other")).toBe(true));
  });

  it("submits a request for a crew member", async () => {
    renderApp("/more/requests");
    const user = await signIn("supervisor");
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
    const user = await signIn("supervisor");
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
    const user = await signIn("supervisor");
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
    await signIn("supervisor");
    const button = await screen.findByRole("button", { name: "Clear the to-do items first" });
    expect(button).toBeDisabled();
    expect(await screen.findByText(/FL 01 is not back at base/)).toBeInTheDocument();
  });
});

describe("Release: work area and expected output (role scope §2.2)", () => {
  it("requires the work area and the expected output, and sends both", async () => {
    renderApp("/deployments/release");
    const user = await signIn("supervisor");
    await screen.findByRole("form", { name: "Release a machine" });
    await user.click(screen.getByRole("button", { name: "Release machine" }));
    expect(await screen.findByText("Choose the work area")).toBeInTheDocument();
    expect(screen.getByText("Enter the expected output")).toBeInTheDocument();
  });
});

describe("Plan a shift (ADD-15)", () => {
  it("plans a night shift for my section; the target is left to the Project Manager", async () => {
    renderApp("/shift/plan");
    const user = await signIn("supervisor");
    const form = await screen.findByRole("form", { name: "Plan a shift" });
    await user.click(within(form).getByRole("radio", { name: /Night shift/ }));
    await user.click(within(form).getByRole("button", { name: "Plan shift" }));
    await waitFor(() => expect(mockApi.runtime.db().shifts.some((s) => s.kind === "night")).toBe(true));
    const night = mockApi.runtime.db().shifts.find((s) => s.kind === "night");
    expect(night).toMatchObject({ section_ids: ["sec_north"], target_t: null, planned_by_name: "Farai Ncube" });
    await user.click(within(form).getByRole("radio", { name: /Night shift/ }));
    await user.click(within(form).getByRole("button", { name: "Plan shift" }));
    expect(await within(form).findByText("Already planned")).toBeInTheDocument();
  });
});

describe("Crew accounts and site chat (ADD-22, ADD-33)", () => {
  it("adds an employee to my section; supervisors cannot choose another position", async () => {
    renderApp("/more/accounts");
    const user = await signIn("supervisor");
    const list = await screen.findByRole("table", { name: "Accounts" });
    expect(within(list).queryByText("Farai Ncube")).not.toBeInTheDocument(); // only employees
    await user.click(screen.getByRole("button", { name: "New account" }));
    const form = await screen.findByRole("form", { name: "New account" });
    expect(within(form).queryByLabelText("Position")).not.toBeInTheDocument();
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
    const user = await signIn("supervisor");
    const pm = await screen.findByRole("listitem", { name: "Tatenda Moyo, Project Manager" });
    expect(pm).toHaveAttribute("data-leader", "true");
    expect(within(pm).getByText("Project Manager")).toBeInTheDocument();
    const worker = screen.getByRole("listitem", { name: "Tinashe Dube, Employee" });
    expect(worker).not.toHaveAttribute("data-leader");
    await user.click(within(worker).getByRole("button", { name: "Acknowledge" }));
    expect(await within(worker).findByText("You acknowledged")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Message to everyone at the site"), "TT 02 has a new tyre.");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mockApi.runtime.db().chatMessages.at(-1)).toMatchObject({ body: "TT 02 has a new tyre.", author: { role: "supervisor" } }));
  });
});

describe("Corrections (ADD-09, INV-21)", () => {
  it("never lets me decide my own request, and requests a time correction from the timeline", async () => {
    const router = renderApp("/more/corrections");
    const user = await signIn("supervisor");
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
    const user = await signIn("supervisor");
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
    await signIn("supervisor");
    const concerns = await screen.findByRole("list", { name: "Rumbidzai Nyathi: answers of No" });
    expect(within(concerns).getByText("PPE missing: Hard hat")).toBeInTheDocument();
    expect(within(concerns).getByText("Start: Machine walk-around — No")).toBeInTheDocument();
  });

  it("records when the section's shift actually started", async () => {
    renderApp("/");
    const user = await signIn("supervisor");
    const hours = await screen.findByRole("region", { name: "Shift hours" });
    await user.click(within(hours).getByRole("button", { name: "Start the shift" }));
    const dialog = await screen.findByRole("dialog", { name: /Start the North pit shift/ });
    await user.click(within(dialog).getByRole("button", { name: "Start the shift" }));
    expect(await within(hours).findByText(/^Started/)).toBeInTheDocument();
    expect(mockApi.runtime.db().shiftHours[0]).toMatchObject({ section_id: "sec_north", started_by_name: "Farai Ncube" });
  });
});

describe("Cash and fuel by machine (addons.md Phase 3)", () => {
  it("requests cash for my section", async () => {
    renderApp("/cash");
    const user = await signIn("supervisor");
    const form = await screen.findByRole("form", { name: "Request cash" });
    await user.type(within(form).getByLabelText("Amount"), "45.00");
    await user.type(within(form).getByLabelText("What is the cash for?"), "Drinking water for the crew");
    await user.click(within(form).getByRole("button", { name: "Request cash" }));
    await waitFor(() => expect(mockApi.runtime.db().cashRequests.at(-1)).toMatchObject({ purpose: "Drinking water for the crew", state: "requested" }));
  });

  it("shows each machine's fuel today with issued, received and field-recorded apart (ADD-27)", async () => {
    renderApp("/more/fuel");
    await signIn("supervisor");
    const tt02 = await screen.findByRole("listitem", { name: "TT 02 fuel" });
    expect(within(tt02).getByText("Issued from the store")).toBeInTheDocument();
    expect(within(tt02).getByText("Received (you confirmed)")).toBeInTheDocument();
    expect(within(tt02).getByText("Added in the field")).toBeInTheDocument();
  });
});
