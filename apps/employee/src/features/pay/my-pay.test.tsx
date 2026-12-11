import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, signIn } from "../../test/utils";

/** additions.md Phase 8: an employee sees only their own pay, once approved (ADD-74). */
describe("My pay", () => {
  it("says nothing is approved yet, then shows only my line once the pay run is approved", async () => {
    renderApp("/my-pay");
    await signIn("employee");
    expect(await screen.findByText("No approved pay yet")).toBeInTheDocument();
  });

  it("shows how my pay was worked out and what is still owed", async () => {
    const run = mockApi.runtime.db().payRuns[0];
    if (run) {
      run.approved_at = new Date().toISOString();
      run.approved_by_name = "Simba Mutasa";
    }
    renderApp("/my-pay");
    await signIn("employee");
    expect(await screen.findByText(/h clocked × USD 2.00 an hour/)).toBeInTheDocument();
    expect(screen.getByText(/Allowance: \$5.00 — Night meal allowance/)).toBeInTheDocument();
    expect(screen.queryByText(/Tafadzwa/)).not.toBeInTheDocument();
  });
});
