import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, signIn } from "../../test/utils";

/** additions.md Phase 6: rented machines on the machine's record (ADD-78). */
describe("Hire", () => {
  it("shows FL 01's agreement, chargeable time apart from productive time, and hire cost apart from fuel", async () => {
    renderApp("/equipment/register?machine=eq_fl01");
    const user = await signIn("manager");
    const hire = await screen.findByRole("region", { name: "Hire" });
    expect(await within(hire).findByText("Chitungwiza Plant Hire · CPH-HA-2026-031")).toBeInTheDocument();
    const cost = within(hire).getByRole("region", { name: "Hire cost" });
    expect(within(cost).getByText("Productive (working)").nextElementSibling).toHaveTextContent("7 h");
    expect(within(cost).getByText("Chargeable (verified)").nextElementSibling).toHaveTextContent("8 h");
    expect(within(cost).getByText("Hire cost incurred").nextElementSibling).toHaveTextContent("$360.00");
    expect(within(cost).getByText("Balance (invoiced − paid)").nextElementSibling).toHaveTextContent("$160.00");
    expect(cost).toHaveTextContent("fuel and running costs are kept apart");

    // Tatenda verifies Farai's day; it then counts in the cost.
    await user.click(within(hire).getByRole("button", { name: /^Verify / }));
    await waitFor(() => expect(within(cost).getByText("Hire cost incurred").nextElementSibling).toHaveTextContent("$630.00"));
  });

  it("says Hire not configured for a machine without an agreement and records one", async () => {
    renderApp("/equipment/register?machine=eq_ex02");
    const user = await signIn("manager");
    const hire = await screen.findByRole("region", { name: "Hire" });
    expect(await within(hire).findByText("Hire not configured.")).toBeInTheDocument();
    await user.click(within(hire).getByRole("button", { name: "Record a hire agreement" }));
    const form = within(hire).getByRole("form", { name: "Hire agreement for EX 02" });
    await user.type(within(form).getByLabelText("Owner or supplier"), "Mutare Earthmovers");
    await user.type(within(form).getByLabelText("Agreement reference"), "ME-77");
    await user.type(within(form).getByLabelText("Rate"), "320");
    await user.selectOptions(within(form).getByLabelText("Rate basis"), "daily");
    await user.selectOptions(within(form).getByLabelText("Standby time"), "part_rate");
    await user.click(within(form).getByRole("button", { name: "Save the agreement" }));
    expect(await within(form).findByText("The part of the rate charged, 1–100 %")).toBeInTheDocument();
    await user.type(within(form).getByLabelText("Part of the rate for standby (%)"), "50");
    await user.click(within(form).getByRole("button", { name: "Save the agreement" }));
    await waitFor(() => expect(mockApi.runtime.db().hireAgreements.find((a) => a.equipment.id === "eq_ex02")).toMatchObject({ rate_basis: "daily", standby_pct: 50 }));
  });
});
