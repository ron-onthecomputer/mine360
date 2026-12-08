import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, setOnline, signIn } from "../../test/utils";

describe("Delay notes (outbox, INV-22)", () => {
  it("lists every section's deployments, saves offline and sends once back online", { timeout: 20_000 }, async () => {
    renderApp("/more/delay-notes");
    const user = await signIn("farai");
    const select = await screen.findByLabelText("Deployment", {}, { timeout: 10_000 });
    const options = within(select).getAllByRole("option").map((o) => o.textContent);
    expect(options.some((o) => o?.startsWith("FL 01"))).toBe(true);
    expect(options.some((o) => o?.startsWith("EX 02"))).toBe(true); // ADD-37: the Site manager is site-wide

    const save = screen.getByRole("button", { name: "Save and send note" });
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    expect(await screen.findByText("Choose the deployment")).toBeInTheDocument();

    setOnline(false);
    await user.selectOptions(select, "dep_fl01");
    await user.type(screen.getByLabelText("What caused the delay?"), "Waiting for TT 01 to come back from the wash plant");
    await user.click(save);
    expect(await screen.findByRole("link", { name: "Outbox: Waiting to send (1)" })).toBeInTheDocument();
    expect(mockApi.runtime.db().delayNotes).toHaveLength(0);

    act(() => setOnline(true));
    await waitFor(() => expect(mockApi.runtime.db().delayNotes).toHaveLength(1), { timeout: 5000 });
    expect(mockApi.runtime.db().delayNotes[0]).toMatchObject({ deployment_id: "dep_fl01", reported_by_id: "usr_farai" });
    const mine = screen.getByRole("region", { name: "Your delay notes on this phone" });
    expect(await within(mine).findByText("Sent ✓")).toBeInTheDocument();
  });
});
