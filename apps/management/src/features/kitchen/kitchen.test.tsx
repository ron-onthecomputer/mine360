import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, signIn } from "../../test/utils";

/** additions.md Phase 7: the kitchen plan (ADD-71) and kitchen stores (ADD-72). */
describe("Kitchen", () => {
  it("shows today's lunch with headcount, stock, a shortage and the cost of priced items only", async () => {
    renderApp("/kitchen");
    await signIn("manager");
    const lunch = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-plan="mp_today_lunch"]');
      if (!el) throw new Error("no lunch");
      return el;
    });
    expect(lunch).toHaveTextContent("20 portions planned");
    expect(lunch).toHaveTextContent("2 visitors, 1 contractors");
    expect(within(lunch).getByText("Cabbage").closest("tr")).toHaveTextContent("Price not configured");
    expect(lunch).toHaveTextContent("$76.90");
    expect(lunch).toHaveTextContent("leaves out Cabbage (no price)");
    expect(within(lunch).getByRole("alert")).toHaveTextContent("Short: Beef: 1 kg short");
    // INV-20 style: the action cannot run while short.
    expect(within(lunch).getByRole("button", { name: "Issue the ingredients" })).toBeDisabled();

    const stores = screen.getByRole("region", { name: "Kitchen stores" });
    expect(within(stores).getByText("Beef").closest("tr")).toHaveTextContent("9 kg");
  });

  it("receives stock, issues the ingredients, confirms them in the kitchen, then records what was served with a reason", async () => {
    renderApp("/kitchen");
    const user = await signIn("manager");
    const stores = await screen.findByRole("region", { name: "Kitchen stores" });
    await user.click(await within(stores).findByRole("button", { name: "Record stock in or out" }));
    const form = within(stores).getByRole("form", { name: "Record stock in or out" });
    await user.selectOptions(within(form).getByLabelText("Item"), "ki_beef");
    await user.type(within(form).getByLabelText("Quantity"), "2");
    await user.click(within(form).getByRole("button", { name: "Record it" }));

    const lunch = document.querySelector<HTMLElement>('[data-plan="mp_today_lunch"]') as HTMLElement;
    const issue = await within(lunch).findByRole("button", { name: "Issue the ingredients" });
    await waitFor(() => expect(issue).toBeEnabled());
    await user.click(issue);
    // additions.md §L: the kitchen confirms what the stores issued before the meal is recorded.
    await user.click(await within(lunch).findByRole("button", { name: "Confirm received in the kitchen" }));
    await user.click(await within(lunch).findByRole("button", { name: "Record what was served" }));
    const actuals = within(lunch).getByRole("form", { name: /What was served/ });
    await user.clear(within(actuals).getByLabelText("Meals served"));
    await user.type(within(actuals).getByLabelText("Meals served"), "16");
    await user.click(within(actuals).getByRole("button", { name: "Record the meal" }));
    expect(await within(actuals).findByText("Served differs from the 20 planned: say why")).toBeInTheDocument();
    await user.type(within(actuals).getByLabelText(/^Reason/), "Four went to the wash plant early");
    await user.click(within(actuals).getByRole("button", { name: "Record the meal" }));
    await waitFor(() => expect(mockApi.runtime.db().kitchenMealPlans.find((p) => p.id === "mp_today_lunch")?.actuals).toMatchObject({ served: 16 }));
  });
});
