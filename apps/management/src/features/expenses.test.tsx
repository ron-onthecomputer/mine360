import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/setup";
import { renderApp, signIn } from "../test/utils";

/** additions.md §L: Expenses (cash after release, the cash book, pay from site cash, diesel prices, hire overtime). */
describe("Expenses", () => {
  it("asks for more money on released cash; the extra waits for an executive", async () => {
    renderApp("/cash?request=cr_ex01_hose");
    const user = await signIn("farai");
    const card = await screen.findByRole("listitem", { name: "Cash request: Hydraulic hose and fittings for EX 01" });
    await user.click(within(card).getByRole("button", { name: "Ask for more money (change after release)" }));
    const form = within(card).getByRole("form", { name: /Ask for more money/ });
    await user.type(within(form).getByLabelText(/Extra needed/), "50");
    await user.type(within(form).getByLabelText("Why is more needed?"), "Two more fittings at the shop");
    await user.click(within(form).getByRole("button", { name: "Ask for the extra" }));
    const changes = await within(card).findByRole("region", { name: "Changes after release" });
    expect(await within(changes).findByText(/Change 1: \+\$50\.00 → new total \$250\.00/)).toBeInTheDocument();
    expect(changes).toHaveTextContent("Waiting for approval");
    expect(changes).toHaveTextContent("One executive");
  });

  it("refuses a second request to the same supplier on its field", async () => {
    renderApp("/cash");
    const user = await signIn("manager");
    const form = await screen.findByRole("form", { name: "Request cash" });
    const ask = async (amount: string) => {
      await user.selectOptions(within(form).getByLabelText("Budget category"), "other");
      await user.type(within(form).getByLabelText("What is the cash for?"), "Grinding discs");
      await user.type(within(form).getByLabelText(/^Supplier/), "Acme Hardware");
      await user.type(within(form).getByLabelText("Item 1"), "Grinding disc");
      await user.type(within(form).getByLabelText("Amount (USD)"), amount);
      await user.click(within(form).getByRole("button", { name: "Request cash" }));
    };
    await ask("400");
    await waitFor(() => expect(mockApi.runtime.db().cashRequests.some((c) => c.supplier === "Acme Hardware")).toBe(true));
    await ask("300");
    expect(await within(form).findByText(/one purchase is not split into smaller requests/)).toBeInTheDocument();
  });

  it("shows the cash book as not configured until the cashier records the opening balance", async () => {
    renderApp("/cash/book");
    const user = await signIn("cashier");
    expect(await screen.findByText("Not configured — record the opening balance")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Record the opening balance" }));
    const form = screen.getByRole("form", { name: "Record in the cash book" });
    await user.type(within(form).getByLabelText("Amount"), "1000");
    await user.click(within(form).getByRole("button", { name: "Record it" }));
    await waitFor(() => expect(mockApi.runtime.db().cashBookEntries).toHaveLength(1));
    expect(await screen.findByText("Site cash (USD) now")).toBeInTheDocument();
    expect(screen.queryByText("Not configured — record the opening balance")).not.toBeInTheDocument();
  });

  it("lets the cashier pay from site cash once an executive approved the run", async () => {
    const db = mockApi.runtime.db();
    const run = db.payRuns.find((r) => r.id === "pr_week");
    if (!run) throw new Error("no pay run");
    run.approved_at = run.prepared_at;
    run.approved_by_name = "Simba Mutasa";
    renderApp("/pay");
    const user = await signIn("cashier");
    const row = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-employee="usr_tinashe"]');
      if (!el) throw new Error("no row");
      return el;
    });
    expect(screen.queryByRole("region", { name: "Pay terms" })).not.toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Record pay" }));
    const form = screen.getByRole("form", { name: "Record pay for Tinashe Dube" });
    expect(within(form).getByLabelText("Paid from")).toHaveValue("site_cash");
    await user.type(within(form).getByLabelText("Reference"), "V-1");
    await user.click(within(form).getByRole("button", { name: "Record the pay" }));
    await waitFor(() => expect(db.payPayments).toMatchObject([{ funding_source: "site_cash", paid_by_name: "Nyasha Gumbo" }]));
  });

  it("shows the stock value oldest delivery first, and the cashier verifies a delivery's price", async () => {
    renderApp("/fuel/ledger");
    const user = await signIn("cashier");
    const main = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-tank="tank_main"]');
      if (!el) throw new Error("no tank");
      return el;
    });
    expect(main).toHaveTextContent("$11,770.00");
    expect(main).toHaveTextContent("1. 1,625 L at USD 1.52/L");
    const price = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-price="fp_week"]');
      if (!el) throw new Error("no price");
      return el;
    });
    await user.click(within(price).getByRole("button", { name: "Checked against the document" }));
    await waitFor(() => expect(mockApi.runtime.db().fuelPrices.find((p) => p.id === "fp_week")?.verified_by_name).toBe("Nyasha Gumbo"));
  });

  it("lists rented machines with their overtime terms", async () => {
    renderApp("/equipment/hire");
    await signIn("manager");
    expect(await screen.findByText(/FL 01 · Chitungwiza Plant Hire/)).toBeInTheDocument();
    const terms = await screen.findByRole("region", { name: "Overtime terms" });
    expect(terms).toHaveTextContent("beyond 8 h a day of chargeable hours");
    expect(terms).toHaveTextContent("1.5 × the hourly rate, rounded up to the half hour");
  });
});
