import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, revoke, setOnline, signIn } from "../../test/utils";

/** Phase 5 of addons-4.md: Stockpile, Wash plant, actual t/L and the tippers' designed load. */
afterEach(() => setOnline(true));

describe("Stockpile (ADD-46, ADD-49, ADD-50)", () => {
  it("shows each pile's trips, the trip-count estimate beside the survey, and how tonnes per trip was worked out", async () => {
    revoke("site_manager", "shift.plan");
    renderApp("/production/stockpile");
    await signIn("manager");
    const table = await screen.findByRole("table", { name: /Stockpiles on/ });
    const hg1 = within(table).getByRole("cell", { name: /HG-1 North high grade/ }).closest("tr") as HTMLElement;
    expect(hg1).toHaveTextContent("High grade");
    expect(hg1).toHaveTextContent("26");
    expect(hg1).toHaveTextContent("520"); // surveyed and fed, beside the estimate (INV-11)
    expect(screen.getByRole("heading", { name: /Tonnes per trip: 18\.3/ })).toBeInTheDocument();
    expect(screen.getByText(/Tippers released this day: TT 01 20 t, TT 02 20 t, TT 03 15 t/)).toBeInTheDocument();
    expect(await screen.findByText("Gate log (38 taps)")).toBeInTheDocument();
    // A role without shift.plan watches: no pile actions (INV-20).
    expect(screen.queryByRole("button", { name: "Open a pile" })).not.toBeInTheDocument();
  });

  it("lets a Site manager open a pile and archive one", async () => {
    renderApp("/production/stockpile");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Open a pile" }));
    const form = screen.getByRole("form", { name: "Open a pile" });
    await user.type(within(form).getByLabelText("Pile name"), "HG-2 North rich seam");
    await user.click(within(form).getByRole("button", { name: "Open pile" }));
    await waitFor(() => expect(mockApi.runtime.db().stockpiles.map((p) => p.name)).toContain("HG-2 North rich seam"));

    await user.click(await screen.findByRole("button", { name: "Archive LG-1 South low grade" }));
    await waitFor(() => expect(mockApi.runtime.db().stockpiles.find((p) => p.id === "pile_lg1")?.active).toBe(false));
  });
});

describe("Wash plant (ADD-47)", () => {
  it("lists the week's entries and needs a reason for a value not measured (INV-10)", async () => {
    renderApp("/production/wash-plant");
    const user = await signIn("manager");
    const table = await screen.findByRole("table", { name: /Wash plant entries/ });
    expect(within(table).getAllByRole("row").length).toBe(3); // header + yesterday + today

    await user.click(screen.getByRole("button", { name: /Record the wash plant/ }));
    const form = screen.getByRole("form", { name: "Record a wash plant entry" });
    await user.selectOptions(within(form).getByLabelText("Source pile"), "pile_lg1");
    await user.type(within(form).getByLabelText("Tonnes fed (t)"), "80");
    await user.type(within(form).getByLabelText("Hours run (h)"), "2");
    await user.click(within(form).getByRole("button", { name: "Save entry" }));
    expect(await within(form).findByText("Say why a value was not measured")).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/Why a value was not measured/), "Smelt tomorrow");
    await user.click(within(form).getByRole("button", { name: "Save entry" }));
    await waitFor(() => expect(mockApi.runtime.db().washPlantRuns.at(-1)).toMatchObject({ tonnes_fed: 80, gold_g: null, missing_reason: "Smelt tomorrow" }));
    expect(await screen.findByText("Not measured — Smelt tomorrow")).toBeInTheDocument();
  });
});

describe("actual tonnes per litre (ADD-53)", () => {
  it("shows the day's stockpile estimate, fuel issued and actual t/L beside the plan", async () => {
    renderApp("/production");
    await signIn("manager");
    const actual = await screen.findByLabelText("Actual tonnes per litre");
    expect(actual).toHaveTextContent("Stockpiled");
    expect(actual).toHaveTextContent("Fuel issued");
    expect(actual).toHaveTextContent("Actual (t/L)");
    expect(within(actual).getAllByText("Trip count est.").length).toBe(2);
  });
});

describe("tipper load (ADD-50)", () => {
  it("shows each tipper's designed load and lets a Site manager set it", async () => {
    renderApp("/equipment/register");
    const user = await signIn("manager");
    const row = (await screen.findByRole("cell", { name: "TT 03" })).closest("tr") as HTMLElement;
    expect(row).toHaveTextContent("15");
    await user.click(within(row).getByRole("button", { name: "Set load for TT 03" }));
    const dialog = await screen.findByRole("dialog", { name: "Designed load: TT 03" });
    const input = within(dialog).getByLabelText("Designed load when full (t)");
    await user.clear(input);
    await user.type(input, "16");
    await user.click(within(dialog).getByRole("button", { name: "Save load" }));
    await waitFor(() => expect(mockApi.runtime.db().equipment.find((e) => e.code === "TT 03")?.designed_capacity_t).toBe(16));
  });
});
