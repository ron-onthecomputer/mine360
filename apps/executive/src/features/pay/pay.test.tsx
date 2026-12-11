import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, signIn } from "../../test/utils";

/** additions.md Phase 8: an executive approves the pay run the Site manager prepared (ADD-74). */
describe("Pay", () => {
  it("lets the Boss approve this week's pay run and shows it on the Decisions page first", async () => {
    renderApp("/decisions");
    const user = await signIn("boss");
    const pending = await screen.findByRole("region", { name: "Pay runs to approve" });
    expect(pending).toHaveTextContent("prepared by Tatenda Moyo");
    await user.click(within(pending).getByRole("link", { name: "Open the pay runs to approve" }));
    const run = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-run="pr_week"]');
      if (!el) throw new Error("no run");
      return el;
    });
    expect(run).toHaveTextContent("Pay terms not set");
    await user.click(within(run).getByRole("button", { name: "Approve version 1" }));
    await waitFor(() => expect(mockApi.runtime.db().payRuns[0]?.approved_by_name).toBe("Simba Mutasa"));
    expect(await within(run).findByText("Approved")).toBeInTheDocument();
  });
});
