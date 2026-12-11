import { screen, waitFor, within } from "@testing-library/react";
import { delay, http } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { mockApi, server } from "../test/setup";
import { MOCK_API, renderApp, setOnline, signIn } from "../test/utils";

/** Phase 6 of addons-4.md: the Boss's portal (ADD-54…59) over the seeded day. */
const db = () => mockApi.runtime.db();
const card = async (name: string | RegExp) => screen.findByRole("region", { name });

afterEach(() => setOnline(true));

describe("summary (ADD-54)", () => {
  it("puts what needs the Boss first and keeps fuel figures apart", async () => {
    renderApp("/");
    await signIn("boss");
    const decide = await screen.findByRole("region", { name: "Needs your decision" });
    expect(await within(decide).findByText("5 decision(s) wait for you")).toBeInTheDocument();
    // ADD-83: each request with its purpose, requester and amount.
    const cash = await within(decide).findByRole("list", { name: "Cash requests waiting for you" });
    expect(within(cash).getAllByRole("listitem").length).toBeGreaterThan(0);
    // ADD-58: nothing was issued beyond the plan, so nothing is flagged for it.
    expect(within(decide).queryByText(/issued beyond the fuel plan/)).not.toBeInTheDocument();
    const fuel = await card("Fuel: open the plan and forecast");
    expect(fuel).toHaveTextContent("Planned440 L");
    expect(fuel).toHaveTextContent("Issued from the store340 L");
    expect(fuel).toHaveTextContent("Beyond the plan0 L");
    expect(within(fuel).getByRole("link", { name: "Fuel: open the plan and forecast" })).toHaveAttribute("href", expect.stringMatching(/^\/plan\?date=/));
  });

  it("splits cash within the budget from cash the Boss approved, and shows the unexplained balance (INV-17)", async () => {
    renderApp("/");
    await signIn("boss");
    const cash = await card("Cash: open the cash summary");
    expect(cash).toHaveTextContent("Approved within the budget$200.00");
    expect(cash).toHaveTextContent("Approved outside the budget$25.00");
    expect(cash).toHaveTextContent("Waiting for you (2)$2,545.00");
    expect(cash).toHaveTextContent("Still to explain$0.00");
  });

  it("shows every stage by section on Production, and a stage nobody recorded says so (INV-16)", async () => {
    renderApp("/production");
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

describe("at a glance (charts)", () => {
  const ago = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Harare" }).format(new Date(Date.now() - days * 86_400_000));
  const tableRows = (figure: HTMLElement) => within(figure).getAllByRole("row").slice(1);

  it("leads with the headline figures, right under the decisions", async () => {
    renderApp("/");
    await signIn("boss");
    const gold = await screen.findByRole("region", { name: "Gold recovered" });
    await waitFor(() => expect(gold).toHaveTextContent(/36\sg/));
    expect(gold).toHaveTextContent(/Plan 60\sg · measured/);
    expect(screen.getByRole("region", { name: "Tonnes processed" })).toHaveTextContent(/500\st/);
    const fuel = screen.getByRole("region", { name: "Fuel issued" });
    expect(fuel).toHaveTextContent(/340\sL/);
    expect(fuel).toHaveTextContent(/of 440\sL planned \(77%\)/);

    // After the decisions, before the detail cards (ADD-83).
    const attention = screen.getByRole("region", { name: "Needs your decision" });
    const fuelDetail = await card("Fuel: open the plan and forecast");
    expect(attention.compareDocumentPosition(gold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(gold.compareDocumentPosition(fuelDetail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("charts the week's fuel and output day by day, plan and actual as separate lines (INV-11)", async () => {
    renderApp("/");
    await signIn("boss");
    const fuel = await within(await card(/^Fuel per day/)).findByRole("figure", { name: "Fuel per day" });
    expect(within(fuel).getByRole("list", { name: "Legend" })).toHaveTextContent("Issued from the storePlanned");
    const days = tableRows(fuel);
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toHaveTextContent(/340\sL.*440\sL/);
    // Every day of the week's history stays within its plan (ADD-58).
    expect(days[0]).toHaveTextContent(/435\sL.*465\sL/);

    const output = await within(await card("Output per day")).findByRole("figure", { name: "Output per day" });
    expect(tableRows(output).at(-1)).toHaveTextContent(/520\st.*500\st/);
  });

  it("shows people and machines as donuts, and names machines used with nobody recorded", async () => {
    renderApp("/");
    await signIn("boss");
    const attendance = await within(await card("People on shift")).findByRole("figure", { name: "Attendance" });
    expect(attendance).toHaveTextContent("75%present");
    expect(within(attendance).getByRole("list", { name: "Legend" })).toHaveTextContent("Present675%");

    const machinesCard = await card(/^Machines on /);
    const machines = await within(machinesCard).findByRole("figure", { name: "Machines" });
    expect(machines).toHaveTextContent("4/8working");
    expect(within(machines).getByRole("list", { name: "Legend" })).toHaveTextContent("Nobody recorded338%");
    expect(machinesCard).toHaveTextContent("Used with nobody recorded: TT 02, TT 03, WP 01");
  });

  it("orders the charts fuel per day, cash, output per day, fuel per machine, then people and machines", async () => {
    renderApp("/");
    await signIn("boss");
    await screen.findByRole("figure", { name: "Fuel per day" });
    const titles = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent ?? "");
    const order = ["Fuel per day", "Cash per category", "Output per day", "Fuel per machine", "People on shift", "Machines on"].map((t) => titles.findIndex((x) => x.startsWith(t)));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(titles.some((t) => t.startsWith("Problems per section"))).toBe(false);
  });

  it("compares fuel per machine with its plan in columns, and shows cash per category as a pie", async () => {
    renderApp("/");
    await signIn("boss");
    const perMachine = await within(await card(/^Fuel per machine/)).findByRole("figure", { name: "Fuel per machine" });
    const ex01 = tableRows(perMachine).find((r) => r.textContent?.startsWith("EX 01"));
    expect(ex01).toHaveTextContent(/100\sL.*110\sL/);
    const cashCard = await card("Cash per category");
    const pie = await within(cashCard).findByRole("figure", { name: "Cash per category" });
    expect(within(pie).getByRole("list", { name: "Legend" })).toHaveTextContent("Fuel$2,50090%");
    // The table keeps the split the pie leaves out: within the budget, outside it, waiting (ADD-56).
    const parts = within(cashCard).getAllByRole("row").find((r) => r.textContent?.startsWith("Parts"));
    expect(parts).toHaveTextContent("Parts$200$0$0$200");
  });

  it("shows an empty state for each chart that has nothing to show", async () => {
    renderApp(`/?view=day&date=${ago(30)}`);
    await signIn("boss");
    expect(await within(await card("People on shift")).findByText("No attendance marked")).toBeInTheDocument();
    expect(await within(await card(/^Fuel per day/)).findByText("No fuel planned or issued")).toBeInTheDocument();
    expect(await within(await card("Output per day")).findByText("Nothing recorded yet")).toBeInTheDocument();
    expect(within(await card("Cash per category")).getByText("No cash requested")).toBeInTheDocument();
    expect(await within(await card(/^Fuel per machine/)).findByText("No fuel plan for this day")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Gold recovered" })).toHaveTextContent("Not recorded");
  });

  it("holds each chart's place with a loading state while the data loads", async () => {
    server.use(
      http.get(`${MOCK_API}/executive/summary`, async () => {
        await delay("infinite");
      }),
      http.get(`${MOCK_API}/executive/trend`, async () => {
        await delay("infinite");
      }),
    );
    renderApp("/");
    await signIn("boss");
    expect(await screen.findByRole("status", { name: "Loading people on shift" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading fuel per day" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading output per day" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading cash per category" })).toBeInTheDocument();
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

  it("needs two different executives above USD 2,000 and moves the first approval to 'waiting on another executive' (ADD-60/61)", async () => {
    renderApp("/decisions");
    const user = await signIn("boss");
    const subject = "Diesel from the Bindura depot (store tank low)";
    const forMe = await screen.findByRole("list", { name: "Cash requests for your decision" });
    const item = within(forMe).getByText(`${subject}: $2,500.00`).closest("li") as HTMLElement;
    expect(within(item).getByTestId("approval-progress")).toHaveTextContent("0 of 2 approvals");
    expect(item).toHaveTextContent("Two different executives");
    await user.click(within(item).getByRole("button", { name: `Approve ${subject}` }));
    const dialog = await screen.findByRole("dialog", { name: `Approve ${subject}` });
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    const waiting = await screen.findByRole("list", { name: "Cash requests waiting on another executive" });
    expect(within(waiting).getByTestId("approval-progress")).toHaveTextContent("1 of 2 approvals");
    expect(within(waiting).getByText(/First approval: Simba Mutasa/)).toBeInTheDocument();
    expect(db().cashRequests.find((c) => c.id === "cr_north_diesel")?.state).toBe("requested");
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
    const day = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Harare" }).format(new Date(Date.now() + offset * 86_400_000));
    renderApp(`/plan?view=day&date=${day(0)}`);
    await signIn("boss");
    const total = await card(/in total$/);
    expect(within(total).getByRole("region", { name: "Expected tonnes" })).toHaveTextContent("900 t");
    expect(within(total).getByRole("region", { name: "Expected gold" })).toHaveTextContent("60 g");
    expect(screen.getByRole("region", { name: "Forecast tonnes today" })).toBeInTheDocument();
  });

  it("shows the days of a future week that have no plan yet", async () => {
    const nextWeek = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Harare" }).format(new Date(Date.now() + 7 * 86_400_000));
    renderApp(`/plan?view=week&date=${nextWeek}`);
    await signIn("boss");
    expect(await screen.findAllByText(/: no plan yet/)).toHaveLength(7);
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
