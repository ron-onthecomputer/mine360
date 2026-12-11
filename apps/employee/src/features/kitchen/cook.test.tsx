import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, signIn } from "../../test/utils";

/** additions.md §L (CQ-85): the cook confirms what the stores issued and records the meal. */
describe("The cook's Kitchen", () => {
  it("lands the cook on the Kitchen, confirms the issued ingredients arrived, and records the meal with what was used", async () => {
    const db = mockApi.runtime.db();
    // The stores issued today's lunch (beef topped up first).
    const lunch = db.kitchenMealPlans.find((p) => p.id === "mp_today_lunch");
    if (!lunch) throw new Error("seed changed");
    lunch.issued_at = new Date().toISOString();
    lunch.issued_by_name = "Chipo Sibanda";
    renderApp("/");
    const user = await signIn("cook");
    expect(await screen.findByRole("heading", { level: 1, name: "Kitchen" })).toBeInTheDocument();
    const card = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-plan="mp_today_lunch"]');
      if (!el) throw new Error("no lunch");
      return el;
    });
    await user.click(within(card).getByRole("button", { name: "It arrived in the kitchen" }));
    await user.click(await within(card).findByRole("button", { name: "Record the meal" }));
    const form = within(card).getByRole("form", { name: "Record Lunch" });
    await user.clear(within(form).getByLabelText(/^Beef used/));
    await user.type(within(form).getByLabelText(/^Beef used/), "9.5");
    await user.click(within(form).getByRole("button", { name: "Record the meal" }));
    await waitFor(() =>
      expect(db.kitchenMealPlans.find((p) => p.id === "mp_today_lunch")).toMatchObject({
        received_by_name: "Rudo Chikwanha",
        actuals: { served: 20, recorded_by_name: "Rudo Chikwanha", ingredients_used: expect.arrayContaining([{ item_id: "ki_beef", quantity: 9.5 }]) },
      }),
    );
  });
});
