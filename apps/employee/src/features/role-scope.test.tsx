import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { mockApi } from "../test/setup";
import { renderApp, signIn } from "../test/utils";

function mockPosition() {
  const coords = { latitude: -17.1003, longitude: 31.0497, accuracy: 8 };
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: vi.fn((ok: PositionCallback) => ok({ coords, timestamp: Date.now() } as GeolocationPosition)) },
  });
}

describe("Today (docs/role-scope.md §3.1)", () => {
  it("shows my status, supervisor, work area, tasks and progress — no finances", async () => {
    renderApp("/");
    await signIn("employee");
    expect(await screen.findByText("Farai Ncube")).toBeInTheDocument(); // supervisor
    expect(screen.getByText("North pit (block B)")).toBeInTheDocument(); // work area
    expect(await screen.findByText(/You confirmed this assignment at/)).toBeInTheDocument();
    const tasks = screen.getByRole("heading", { name: /Tasks for today/ }).closest("section") as HTMLElement;
    expect(within(tasks).getByText("Complete the safety checklist and confirm your PPE")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Safety checklist" })).toHaveTextContent("PPE available");
    const progress = screen.getByRole("heading", { name: "My progress · EX 01" }).closest("section") as HTMLElement;
    expect(within(progress).getByText("230")).toBeInTheDocument();
    expect(within(progress).getAllByText("Simulated – pilot pending").length).toBeGreaterThan(0); // INV-25
    expect(screen.queryByText(/unexplained/i)).not.toBeInTheDocument();
  });

  it("sends a Safety stop as a critical problem report through the outbox (SCP-13)", async () => {
    mockPosition();
    const db = mockApi.runtime.db();
    const dep = db.deployments.find((d) => d.id === "dep_ex01");
    if (dep) dep.status = "working";
    renderApp("/");
    const user = await signIn("employee");
    const stop = await screen.findByRole("button", { name: "Safety stop" });
    await waitFor(() => expect(stop).toBeEnabled()); // the outbox opens first
    await user.click(stop);
    const dialog = await screen.findByRole("dialog", { name: "Send a Safety stop?" });
    await user.type(within(dialog).getByLabelText("What is dangerous? (optional)"), "Bank is cracking above the dig face");
    await user.click(within(dialog).getByRole("button", { name: "Send Safety stop" }));
    await waitFor(() => expect(db.problemReports.some((p) => p.kind === "safety_stop" && p.reported_by_id === "usr_tinashe")).toBe(true), { timeout: 5000 });
    const report = db.problemReports.find((p) => p.kind === "safety_stop");
    expect(report?.description).toContain("Bank is cracking");
    expect(report?.equipment_id).toBe("eq_ex01");
    expect(db.notifications[0]).toMatchObject({ severity: "critical", kind: "safety_stop" });
  });

  it("requires every checklist answer and says what PPE is missing (SCP-12)", async () => {
    mockApi.runtime.db().checklists = [];
    renderApp("/");
    const user = await signIn("employee");
    const form = await screen.findByRole("form", { name: "Safety checklist" });
    await user.click(within(form).getByRole("button", { name: "Save checklist" }));
    expect((await within(form).findAllByText("Answer yes or no")).length).toBe(4);
    for (const radio of within(form).getAllByRole("radio", { name: "Yes" }).slice(0, 4)) await user.click(radio);
    const ppe = within(form).getByRole("group", { name: /Is your PPE available/ });
    await user.click(within(ppe).getByRole("radio", { name: "No" }));
    await user.click(within(form).getByRole("button", { name: "Save checklist" }));
    expect(await within(form).findByText("Say what PPE is missing")).toBeInTheDocument();
    await user.type(within(form).getByLabelText("What PPE is missing?"), "Ear protection");
    await user.click(within(form).getByRole("button", { name: "Save checklist" }));
    await waitFor(() => expect(mockApi.runtime.db().checklists).toHaveLength(1));
    expect(mockApi.runtime.db().checklists[0]).toMatchObject({ ppe_ok: false, ppe_missing: "Ear protection" });
    expect(await screen.findByRole("region", { name: "Safety checklist" })).toHaveTextContent("PPE missing: Ear protection");
  });
});

describe("Requests (SCP-09)", () => {
  it("sends a PPE request for myself and keeps receipts on the same page", async () => {
    renderApp("/requests");
    const user = await signIn("employee");
    const form = await screen.findByRole("form", { name: "New request" });
    await user.click(within(form).getByRole("radio", { name: "Food or water" }));
    await user.type(within(form).getByLabelText("Tell us more (what, size, how many)"), "Two litres of drinking water");
    await user.click(within(form).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(mockApi.runtime.db().shiftRequests.some((r) => r.note === "Two litres of drinking water")).toBe(true));
    expect(mockApi.runtime.db().shiftRequests.find((r) => r.note === "Two litres of drinking water")).toMatchObject({
      kind: "food",
      for_employee: { name: "Tinashe Dube" },
    });
    const list = await screen.findByRole("list", { name: "My requests" });
    expect(await within(list).findByText("Two litres of drinking water")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cash and receipts" })).toBeInTheDocument();
  });
});

describe("Safety (ADD-12, ADD-13, ADD-14)", () => {
  it("shows the site rules until confirmed, a hazard in my section, and what happened to my report", async () => {
    const db = mockApi.runtime.db();
    db.problemReports.push(
      {
        id: "prb_rocks", client_id: "rocks", received_at: new Date().toISOString(), kind: "unsafe_condition", section_id: "sec_north",
        status: "open", description: "Loose rocks above the haul road", reported_by_id: "usr_farai", occurred_at: new Date().toISOString(), has_photo: false,
      },
      {
        id: "prb_mine", client_id: "mine", received_at: new Date().toISOString(), kind: "breakdown", section_id: "sec_north", status: "open",
        acknowledged_by_name: "Farai Ncube", acknowledged_at: new Date().toISOString(), description: "Boom hose leaking",
        reported_by_id: "usr_tinashe", occurred_at: new Date().toISOString(), has_photo: false,
      },
    );
    renderApp("/");
    const user = await signIn("employee");
    expect(await screen.findByText("Unsafe condition in your section")).toBeInTheDocument();
    const reports = await screen.findByRole("region", { name: "My reports" });
    expect(within(reports).getByText(/Seen by Farai Ncube/)).toBeInTheDocument();
    const rules = await screen.findByRole("region", { name: "Site safety rules" });
    await user.click(within(rules).getByRole("button", { name: "I have read these rules and will follow them" }));
    expect(await within(rules).findByText(/You confirmed these rules/)).toBeInTheDocument();
    expect(db.safetyAcks).toEqual([expect.objectContaining({ user_id: "usr_tinashe", version: 1 })]);
  });
});

describe("Tasks from the supervisor (#41)", () => {
  it("ticks a task and shows who gave it", async () => {
    renderApp("/");
    const user = await signIn("employee");
    const tasks = await screen.findByRole("region", { name: /Tasks for today/ });
    expect(within(tasks).getAllByText("From Farai Ncube").length).toBe(2);
    await user.click(within(tasks).getByRole("button", { name: "Done: Grease the EX 01 bucket pins at lunch (12:00–12:30, North pit (block B), EX 01)" }));
    await waitFor(() => expect(mockApi.runtime.db().crewTasks.find((t) => t.id === "tsk_tinashe_grease")).toMatchObject({ done_by_name: "Tinashe Dube" }));
  });
});
