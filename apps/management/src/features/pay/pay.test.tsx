import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, signIn } from "../../test/utils";

/** additions.md Phase 8: pay terms (ADD-73) and pay runs (ADD-74) in Management. */
describe("Pay", () => {
  it("shows the week's pay run worked out from the records, with no amount where pay terms are missing", async () => {
    renderApp("/pay");
    await signIn("manager");
    const run = await screen.findByRole("region", { name: /^Pay run / });
    expect(within(run).getByText("Waiting for an executive's approval")).toBeInTheDocument();
    const row = (id: string) => run.querySelector<HTMLElement>(`[data-employee="${id}"]`) as HTMLElement;
    expect(row("usr_tafadzwa")).toHaveTextContent("1 day(s) present × USD 14.00 a day");
    expect(row("usr_tinashe")).toHaveTextContent("Allowance (+) $5.00: Night meal allowance");
    expect(row("usr_nomsa")).toHaveTextContent("Pay terms not set");
    // The Site manager prepares; approval happens in the Executive portal (INV-21).
    expect(within(run).queryByRole("button", { name: /Approve/ })).not.toBeInTheDocument();
    const terms = screen.getByRole("region", { name: "Pay terms" });
    expect(terms).toHaveTextContent("Tinashe Dube: Hourly $2.00");
  });

  it("adds a deduction with its reason", async () => {
    renderApp("/pay");
    const user = await signIn("manager");
    const run = await screen.findByRole("region", { name: /^Pay run / });
    await user.click(within(run).getByRole("button", { name: /Add overtime/ }));
    const form = within(run).getByRole("form", { name: /Add overtime/ });
    await user.selectOptions(within(form).getByLabelText("Employee"), "usr_tafadzwa");
    await user.selectOptions(within(form).getByLabelText("What"), "deduction");
    await user.type(within(form).getByLabelText("Amount"), "2");
    await user.click(within(form).getByRole("button", { name: "Record the change" }));
    expect(await within(form).findByText("Say what it is for")).toBeInTheDocument();
    await user.type(within(form).getByLabelText("What it is for"), "Lost hard hat");
    await user.click(within(form).getByRole("button", { name: "Record the change" }));
    await waitFor(() => expect(mockApi.runtime.db().payAdjustments.some((a) => a.kind === "deduction" && a.note === "Lost hard hat")).toBe(true));
  });
});
