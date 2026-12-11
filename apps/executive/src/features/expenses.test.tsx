import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/setup";
import { renderApp, signIn } from "../test/utils";

/** additions.md §L: the executive's decisions on changes after release and fuel in USD; what suppliers owe; the cash book. */
describe("Expenses and decisions (additions.md §L)", () => {
  it("shows fuel beyond the plan in USD, valued oldest delivery first", async () => {
    renderApp("/decisions");
    await signIn("boss");
    const note = await screen.findByTestId("fuel-money-check");
    expect(note).toHaveTextContent("Worth $91.20");
    expect(note).toHaveTextContent("One executive · limit $500.00");
    expect(note).toHaveTextContent("60 L at USD 1.52/L (invoice ZP-5371, Zuva Petroleum)");
  });

  it("approves a change after release at the level of its new total", async () => {
    const db = mockApi.runtime.db();
    const hose = db.cashRequests.find((c) => c.id === "cr_ex01_hose");
    if (!hose) throw new Error("seed changed");
    hose.amendments = [
      {
        id: "am_test", version: 1, extra: { amount: "50.00", currency: "USD" }, new_total: { amount: "250.00", currency: "USD" }, reason: "Two more fittings",
        lines: null, charges: null, requested_by_name: "Farai Ncube", requested_at: new Date().toISOString(), status: "requested", approvals_required: 1,
        approvals: [], total_usd: { amount: "250.00", currency: "USD" }, within_budget: false, decided_by_name: null, decided_at: null, decision_note: null,
      },
    ];
    db.amendmentPeople.am_test = { requested_by: "usr_farai", approvers: [] };
    renderApp("/decisions");
    const user = await signIn("boss");
    const list = await screen.findByRole("list", { name: "Changes and closures for your decision" });
    expect(list).toHaveTextContent("Hydraulic hose and fittings for EX 01: +$50.00 → $250.00");
    await user.click(within(list).getByRole("button", { name: /Approve change 1/ }));
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(db.cashRequests.find((c) => c.id === "cr_ex01_hose")?.amendments?.[0]?.status).toBe("approved"));
  });

  it("lists what suppliers owe and lets an executive who did not raise it waive it", async () => {
    const db = mockApi.runtime.db();
    const hose = db.cashRequests.find((c) => c.id === "cr_ex01_hose");
    if (!hose) throw new Error("seed changed");
    hose.obligations = [
      {
        id: "so_test", cash_request_id: hose.id, purpose: hose.purpose, supplier: "Bindura Hydraulics", kind: "credit", line_index: null, item: null, quantity: null,
        amount: { amount: "5.00", currency: "USD" }, reason: "Late delivery discount", status: "open", raised_by_name: "Tatenda Moyo", raised_at: new Date().toISOString(),
        settlement: null, settled_by_name: null, settled_at: null, settlement_note: null, settlement_reference: null, into_site_cash: false,
      },
    ];
    db.obligationRaisers.so_test = "usr_tatenda";
    renderApp("/cash");
    const user = await signIn("boss");
    const owed = await screen.findByRole("list", { name: "Open supplier obligations" });
    expect(owed).toHaveTextContent("Credit note $5.00 from Bindura Hydraulics");
    await user.click(within(owed).getByRole("button", { name: "Waive it" }));
    await user.type(await screen.findByLabelText("Why is nothing more owed?"), "Supplier closed down");
    await user.click(screen.getByRole("button", { name: "Waive" }));
    await waitFor(() => expect(db.cashRequests.find((c) => c.id === hose.id)?.obligations?.[0]?.status).toBe("waived"));
  });

  it("shows the cash book as not configured until the cashier records the opening balance", async () => {
    renderApp("/cash-book");
    await signIn("boss");
    expect((await screen.findAllByText("Not configured")).length).toBeGreaterThan(0);
  });
});
