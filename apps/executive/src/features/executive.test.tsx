import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { mockApi } from "../test/setup";
import { renderApp, setOnline, signIn } from "../test/utils";

/** Phase 6 of addons-4.md: the Boss's portal (ADD-54…59) over the seeded day. */
const db = () => mockApi.runtime.db();
const card = async (name: string | RegExp) => screen.findByRole("region", { name });

afterEach(() => setOnline(true));

describe("summary (ADD-54)", () => {
  it("puts what needs the Boss first and keeps fuel figures apart", async () => {
    renderApp("/");
    await signIn("boss");
    const attention = await screen.findByRole("region", { name: "Needs your attention" });
    expect(within(attention).getByText("4 decision(s) wait for you")).toBeInTheDocument();
    // ADD-58: nothing was issued beyond the plan, so nothing is flagged for it.
    expect(within(attention).queryByText(/issued beyond the fuel plan/)).not.toBeInTheDocument();
    const fuel = await card(/^Fuel/);
    expect(fuel).toHaveTextContent("Planned440 L");
    expect(fuel).toHaveTextContent("Issued from the store340 L");
    expect(fuel).toHaveTextContent("Beyond the plan0 L");
    expect(within(fuel).getByRole("link", { name: "Fuel: open the plan and forecast" })).toHaveAttribute("href", expect.stringMatching(/^\/plan\?date=/));
  });

  it("splits cash within the budget from cash the Boss approved, and shows the unexplained balance (INV-17)", async () => {
    renderApp("/");
    await signIn("boss");
    const cash = await card(/^Cash/);
    expect(cash).toHaveTextContent("Approved within the budget$200.00");
    expect(cash).toHaveTextContent("Approved outside the budget$25.00");
    expect(cash).toHaveTextContent("Waiting for you (2)$2,545.00");
    expect(cash).toHaveTextContent("Still to explain$0.00");
  });

  it("shows every stage by section, and a stage nobody recorded says so (INV-16)", async () => {
    renderApp("/");
    await signIn("boss");
    const table = await screen.findByRole("table", { name: "Each stage by section" });
    const north = within(table).getByRole("rowheader", { name: "North pit" }).closest("tr") as HTMLElement;
    expect(within(north).getAllByRole("cell")[0]).toHaveTextContent("520");
    expect(within(north).getAllByRole("cell")[1]).toHaveTextContent("Not recorded");
    // INV-11: the plan, the trip estimate and the measured figure side by side.
    expect(await screen.findByRole("region", { name: "Expected tonnes (plan)" })).toHaveTextContent("900 t");
    expect(screen.getByRole("region", { name: "Stockpile from trip counts" })).toHaveTextContent("659.9 t");
    expect(screen.getByRole("region", { name: "Stockpiled (measured)" })).toHaveTextContent("520 t");
  });
});

describe("machines (ADD-55)", () => {
  it("names who ran each machine and says when nobody is recorded", async () => {
    renderApp("/machines");
    await signIn("boss");
    const table = await screen.findByRole("table", { name: "Machines and who ran them" });
    const row = (code: string) => within(table).getByRole("rowheader", { name: new RegExp(`^${code}`) }).closest("tr") as HTMLElement;
    expect(row("EX 01")).toHaveTextContent("Tinashe Dube (release)");
    expect(row("EX 01")).toHaveTextContent("100 / 110");
    expect(row("TT 01")).toHaveTextContent("Kudakwashe Marufu (crew list)");
    expect(row("TT 02")).toHaveTextContent("Nobody recorded");
    expect(row("FL 01")).toHaveTextContent("40 / 50");
    expect(row("FL 01")).not.toHaveTextContent("beyond plan");
    expect(row("GEN 01")).toHaveTextContent("Not used");
  });
});

describe("cash (ADD-56)", () => {
  it("shows each category against the budget and each request's history", async () => {
    renderApp("/cash");
    const user = await signIn("boss");
    const table = await screen.findByRole("table", { name: "Cash per budget category" });
    const transport = within(table).getByRole("rowheader", { name: "Transport" }).closest("tr") as HTMLElement;
    expect(transport).toHaveTextContent("No approved line");
    expect(transport).toHaveTextContent("$25.00");
    await user.click(await screen.findByText("Hydraulic hose and fittings for EX 01"));
    const history = screen.getByRole("list", { name: "History of Hydraulic hose and fittings for EX 01" });
    expect(history).toHaveTextContent("Approved by System");
    expect(history).toHaveTextContent("Change returned by Nyasha Gumbo");
  });
});

describe("decisions (ADD-59)", () => {
  it("lets the Boss approve a budget line", async () => {
    renderApp("/decisions");
    const user = await signIn("boss");
    await user.click(await screen.findByRole("button", { name: "Approve the PPE line" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve the PPE line" });
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(db().budgetPlans.flatMap((p) => p.lines).find((l) => l.id === "bl_ppe")).toMatchObject({ state: "approved", decided_by_name: "Simba Mutasa" }));
  });

  it("asks for a reason to reject cash over the budget (INV-21)", async () => {
    renderApp("/decisions");
    const user = await signIn("boss");
    const subject = "Diesel from the Bindura depot (store tank low)";
    await user.click(await screen.findByRole("button", { name: `Reject ${subject}` }));
    const dialog = await screen.findByRole("dialog", { name: `Reject ${subject}` });
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(await within(dialog).findByText("Say why it is rejected")).toBeInTheDocument();
    expect(db().cashRequests.find((c) => c.id === "cr_north_diesel")?.state).toBe("requested");
    await user.type(within(dialog).getByLabelText("Why is it rejected?"), "Buy from the store delivery on Monday");
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(db().cashRequests.find((c) => c.id === "cr_north_diesel")?.state).toBe("rejected"));
  });

  it("decides fuel beyond the plan, and needs a connection to do so (INV-23)", async () => {
    renderApp("/decisions");
    const user = await signIn("boss");
    const fuel = await card(/^Fuel beyond the plan/);
    expect(await within(fuel).findByText("Planned 50 L · already issued or approved 40 L · 50 L beyond the plan")).toBeInTheDocument();
    setOnline(false);
    for (const button of within(fuel).getAllByRole("button", { name: /Needs connection/ })) expect(button).toBeDisabled();
    setOnline(true);
    await user.click(within(fuel).getByRole("button", { name: "Approve 60 L for FL 01" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve 60 L for FL 01" });
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(db().fuelRequests.find((f) => f.id === "frq_fl01_topup")).toMatchObject({ state: "approved", decided_by_name: "Simba Mutasa" }));
  });
});

describe("plan and forecast (ADD-57)", () => {
  it("shows today's plan with its assumptions, and days without a plan", async () => {
    renderApp("/plan");
    await signIn("boss");
    const total = await card(/in total$/);
    expect(within(total).getByRole("region", { name: "Expected tonnes" })).toHaveTextContent("900 t");
    expect(within(total).getByRole("region", { name: "Expected gold" })).toHaveTextContent("60 g");
    expect(screen.getAllByText(/: no plan yet/).length).toBeGreaterThan(0);
    expect(screen.getByRole("region", { name: "Forecast tonnes today" })).toBeInTheDocument();
  });
});

describe("problems", () => {
  it("lists the open problem reports first", async () => {
    renderApp("/problems");
    await signIn("boss");
    const list = await screen.findByRole("list", { name: "Problem reports" });
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Open");
  });
});
