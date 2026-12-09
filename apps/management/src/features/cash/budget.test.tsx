import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { afterEach, describe, expect, it } from "vitest";
import { mockApi, server } from "../../test/setup";
import { grant, MOCK_API, renderApp, setOnline, signIn } from "../../test/utils";

/** Phase 3 of addons-4.md: Cash › Weekly budget (ADD-38) and cash against it (ADD-39). */
const plan = () => mockApi.runtime.db().budgetPlans.find((p) => p.id === "bp_week");
const line = (id: string) => plan()?.lines.find((l) => l.id === id);
const weekCard = async () => (await screen.findByRole("heading", { level: 2, name: /^Budget / })).closest("section") as HTMLElement;
const rowOf = (card: HTMLElement, category: string) => within(card).getByRole("cell", { name: category }).closest("tr") as HTMLElement;

afterEach(() => {
  server.resetHandlers();
  setOnline(true);
});

describe("Weekly budget (ADD-38)", () => {
  it("shows each line's budget, status, spent and remaining from the server, with words and icons", async () => {
    renderApp("/cash/budget");
    await signIn("manager");
    const card = await weekCard();
    expect(within(card).getByText("Running now")).toBeInTheDocument();
    const parts = rowOf(card, "Parts");
    expect(parts).toHaveTextContent("$400.00");
    expect(parts).toHaveTextContent("Approved");
    expect(parts).toHaveTextContent("$390.00");
    expect(parts).toHaveTextContent("$10.00");
    expect(rowOf(card, "PPE")).toHaveTextContent("Waiting for the Boss");
    expect(rowOf(card, "Transport")).toHaveTextContent('Rejected');
    expect(rowOf(card, "Transport")).toHaveTextContent('"Use the site truck for collections"');
  });

  // ADD-59: the Boss decides in the Executive portal; a site may also let a Site manager decide
  // (Farai: Tatenda proposed the lines, and nobody decides their own, INV-21).
  it("lets whoever may approve the budget approve a line, and asks for a reason to reject one", async () => {
    grant("site_manager", "budget.approve");
    renderApp("/cash/budget");
    const user = await signIn("farai");
    const ppe = rowOf(await weekCard(), "PPE");
    await user.click(within(ppe).getByRole("button", { name: "Reject PPE" }));
    await user.click(within(ppe).getByRole("button", { name: "Reject PPE" }));
    expect(await within(ppe).findByText("Say why the line is rejected")).toBeInTheDocument();
    expect(line("bl_ppe")?.state).toBe("pending");

    await user.click(within(ppe).getByRole("button", { name: "Cancel" }));
    await user.click(within(ppe).getByRole("button", { name: "Approve PPE" }));
    await waitFor(() => expect(line("bl_ppe")).toMatchObject({ state: "approved", decided_by_name: "Farai Ncube" }));
    expect(await within(rowOf(await weekCard(), "PPE")).findByText("Approved")).toBeInTheDocument();
  });

  it("lets a Site manager plan a budget but not decide it", async () => {
    renderApp("/cash/budget");
    const user = await signIn("manager");
    expect(within(await weekCard()).queryByRole("button", { name: /Approve/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Plan a budget" }));
    const form = await screen.findByRole("form", { name: "Plan a budget" });
    // It starts the day after the current plan ends, for a week.
    const first = (within(form).getByLabelText("First day") as HTMLInputElement).value;
    expect(first > (plan()?.ends_on ?? "")).toBe(true);
    await user.click(within(form).getByRole("button", { name: "Send to the Boss" }));
    expect(await within(form).findByText("Give at least one category an amount")).toBeInTheDocument();

    await user.type(within(form).getByLabelText("Fuel budget"), "1800");
    await user.type(within(form).getByLabelText("Food budget"), "250.50");
    await user.click(within(form).getByRole("button", { name: "Send to the Boss" }));
    await waitFor(() => expect(mockApi.runtime.db().budgetPlans).toHaveLength(2));
    const created = mockApi.runtime.db().budgetPlans.at(-1);
    expect(created?.lines.map((l) => [l.category, l.amount.amount, l.state])).toEqual([
      ["fuel", "1800", "pending"],
      ["food", "250.50", "pending"],
    ]);
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 2, name: /^Budget / })).toHaveLength(2));
  });

  it("maps the server's overlap answer onto the first day (INV-07)", async () => {
    server.use(
      http.post(
        `${MOCK_API}/budget-plans`,
        () =>
          HttpResponse.json(
            { type: "about:blank", title: "Check", status: 422, code: "VALIDATION_ERROR", detail: "Overlaps.", errors: [{ field: "starts_on", message: "Overlaps the plan for 1–7 Jan" }] },
            { status: 422 },
          ),
        { once: true },
      ),
    );
    renderApp("/cash/budget");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Plan a budget" }));
    const form = await screen.findByRole("form", { name: "Plan a budget" });
    await user.type(within(form).getByLabelText("Parts budget"), "100");
    await user.click(within(form).getByRole("button", { name: "Send to the Boss" }));
    expect(await within(form).findByText("Overlaps the plan for 1–7 Jan")).toBeInTheDocument();
  });

  it("needs a connection to decide a line (INV-23)", async () => {
    grant("site_manager", "budget.approve");
    renderApp("/cash/budget");
    await signIn("farai");
    const ppe = rowOf(await weekCard(), "PPE");
    setOnline(false);
    const buttons = await within(ppe).findAllByRole("button", { name: "Needs connection" });
    expect(buttons).toHaveLength(2);
    for (const b of buttons) expect(b).toBeDisabled();
  });

  it("is not shown to an employee", async () => {
    renderApp("/cash/budget");
    await signIn("employee");
    expect(await screen.findByText(/wrong workspace|belongs to|Employee app/i)).toBeInTheDocument();
  });
});

describe("cash against the budget (ADD-39)", () => {
  it("shows the budget, spent, remaining and overrun of a request over budget to whoever may approve it", async () => {
    grant("site_manager", "cash.approve");
    renderApp("/cash?request=cr_north_diesel");
    await signIn("farai");
    const card = await screen.findByRole("listitem", { name: /Cash request: Diesel/ });
    expect(within(card).getByText("Fuel")).toBeInTheDocument();
    const budget = within(card).getByLabelText("Fuel budget when requested");
    expect(budget).toHaveTextContent(/Over budget: Fuel/);
    expect(budget).toHaveTextContent("Budget$2,000.00");
    expect(budget).toHaveTextContent("Remaining$2,000.00");
    expect(budget).toHaveTextContent("Over by$500.00");
    expect(within(card).getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });

  it("marks cash approved by the System within budget, and gives a Site manager no Approve button", async () => {
    renderApp("/cash");
    await signIn("manager");
    const hose = await screen.findByRole("listitem", { name: /Cash request: Hydraulic hose/ });
    expect(within(hose).getByText("Within budget")).toBeInTheDocument();
    expect(within(hose).getByText(/approved by the System/)).toBeInTheDocument();
    const water = await screen.findByRole("listitem", { name: /Cash request: Drinking water/ });
    expect(within(water).getByText("No approved Other budget")).toBeInTheDocument();
    expect(within(water).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});
