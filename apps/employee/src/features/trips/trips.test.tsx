import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, setOnline, signIn } from "../../test/utils";

/** ADD-49: the gate guard's trip counter, kept apart from the worker's screens (D5). */
const pile = async (name: string) => (await screen.findByRole("heading", { level: 2, name })).closest("section") as HTMLElement;
const trips = (pileId: string) => mockApi.runtime.db().tripCounts.filter((t) => t.pile_id === pileId && t.counted_by_id === "usr_kudzai");

afterEach(() => setOnline(true));

describe("trip counter (ADD-49)", () => {
  it("opens on the counter with only the guard's own screens, and today's count per pile", async () => {
    renderApp("/");
    await signIn("guard");
    expect(await screen.findByRole("heading", { level: 1, name: "Trip counter" })).toBeInTheDocument();
    const nav = screen.getAllByRole("navigation")[0] as HTMLElement;
    expect(within(nav).getByRole("link", { name: "Trip counter" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Today" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Safety stop/ })).not.toBeInTheDocument();
    expect(await pile("HG-1 North high grade")).toHaveTextContent("26 trips today");
    expect(await pile("LG-1 South low grade")).toHaveTextContent("10 trips today");
  });

  it("counts a tap at once, sends it with the phone's time, and Undo reverses it", async () => {
    renderApp("/trips");
    const user = await signIn("guard");
    const lg1 = await pile("LG-1 South low grade");
    const before = trips("pile_lg1").length;
    const plusLg1 = within(lg1).getByRole("button", { name: "+1 trip to LG-1 South low grade" });
    await waitFor(() => expect(plusLg1).toBeEnabled()); // the outbox database has opened
    await user.click(plusLg1);
    expect(await within(lg1).findByText("11")).toBeInTheDocument();
    await waitFor(() => expect(trips("pile_lg1")).toHaveLength(before + 1));
    expect(trips("pile_lg1").at(-1)).toMatchObject({ kind: "trip", counted_by_name: "Kudzai Nhamo" });

    await user.click(within(lg1).getByRole("button", { name: /Undo last.*on LG-1 South low grade/ }));
    expect(await within(lg1).findByText("10")).toBeInTheDocument();
    await waitFor(() => expect(trips("pile_lg1").at(-1)).toMatchObject({ kind: "undo" }));
  });

  it("keeps counting offline: the tap waits in the outbox and is sent once back online (INV-22)", async () => {
    renderApp("/trips");
    const user = await signIn("guard");
    const hg1 = await pile("HG-1 North high grade");
    const before = trips("pile_hg1").length;
    const plusHg1 = within(hg1).getByRole("button", { name: "+1 trip to HG-1 North high grade" });
    await waitFor(() => expect(plusHg1).toBeEnabled()); // the outbox database has opened
    setOnline(false);
    await user.click(plusHg1);
    expect(await within(hg1).findByText("27")).toBeInTheDocument();
    expect(within(hg1).getByText("(1 waiting to send)")).toBeInTheDocument();
    expect(trips("pile_hg1")).toHaveLength(before);

    setOnline(true);
    await waitFor(() => expect(trips("pile_hg1")).toHaveLength(before + 1));
    await waitFor(() => expect(within(hg1).queryByText("(1 waiting to send)")).not.toBeInTheDocument());
    expect(within(hg1).getByText("27")).toBeInTheDocument();
  });
});
