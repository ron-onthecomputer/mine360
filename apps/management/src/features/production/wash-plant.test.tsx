import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, revoke, signIn } from "../../test/utils";

/** additions.md Phase 4: wash plant shift targets (ADD-69) and clean production (ADD-70). */
describe("Wash plant shift targets", () => {
  it("shows the plant figures with unknown ones as Not configured, and today's target against the records", async () => {
    renderApp("/production/wash-plant");
    await signIn("manager");
    const figures = await screen.findByRole("region", { name: "Wash plant figures" });
    expect(within(figures).getByText("Starting defaults: not confirmed yet")).toBeInTheDocument();
    expect(within(figures).getByText("Loading and feeding capacity").parentElement).toHaveTextContent("Not configured");
    expect(within(figures).getByText("Sustained throughput").parentElement).toHaveTextContent("50 t/h");
    // The observed rate stands beside the configured one.
    expect(within(figures).getByText("Sustained throughput").parentElement).toHaveTextContent(/Observed: 55 t\/h over 2 runs/);

    const targets = screen.getByRole("region", { name: "Shift targets" });
    expect(targets.querySelector("[data-shift]")).toHaveTextContent("520 t feed · 500 t processed from HG-1 North high grade");
    expect(within(targets).getByText(/Day target/)).toHaveTextContent("520 t feed · 500 t processed");
    // INV-11: expected gold is labelled apart from the recorded gold.
    expect(within(targets).getByRole("region", { name: "Gold expected" })).toHaveTextContent("Expected");
    expect(within(targets).getByRole("region", { name: "Gold recovered (recorded)" })).toHaveTextContent("36 g");
  });

  it("changes a shift target with the limits on screen; above the limiting factor a note is required", async () => {
    renderApp("/production/wash-plant");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Change the target" }));
    const form = screen.getByRole("form", { name: "Wash plant target for the day shift" });
    const limits = await within(form).findByRole("region", { name: "Limits for this shift" });
    expect(within(limits).getByText("Limiting factor")).toBeInTheDocument();
    expect(within(limits).getByText("Loading and feeding capacity:").parentElement).toHaveTextContent("Not configured");
    await user.clear(within(form).getByLabelText("Planned feed (t)"));
    await user.type(within(form).getByLabelText("Planned feed (t)"), "450");
    await user.clear(within(form).getByLabelText("Planned processed (t)"));
    await user.type(within(form).getByLabelText("Planned processed (t)"), "430");
    await user.clear(within(form).getByLabelText(/^Note/));
    await user.click(within(form).getByRole("button", { name: "Save the target" }));
    expect(await within(form).findByText(/Above the limit/)).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Note/), "Pile surveyed at 600 t this morning");
    await user.click(within(form).getByRole("button", { name: "Save the target" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Wash plant target for the day shift" })).not.toBeInTheDocument());
    expect(mockApi.runtime.db().washPlantTargets[0]).toMatchObject({ planned_feed_t: 450, planned_processed_t: 430, note: "Pile surveyed at 600 t this morning" });
  });

  it("shows no target or figure controls without the shift.target permission (INV-20)", async () => {
    revoke("site_manager", "shift.target");
    renderApp("/production/wash-plant");
    await signIn("manager");
    await screen.findByRole("region", { name: "Shift targets" });
    expect(screen.queryByRole("button", { name: /Change the target|Confirm or correct/ })).not.toBeInTheDocument();
  });
});

describe("Clean production", () => {
  it("lists yesterday's handed-over record with concentrate apart from gold, and starts today's", async () => {
    renderApp("/production/clean");
    const user = await signIn("manager");
    const record = (id: string) =>
      waitFor(() => {
        const el = document.querySelector<HTMLElement>(`[data-record="${id}"]`);
        if (!el) throw new Error(`No record ${id}`);
        return el;
      });
    const done = await record("cp_y");
    expect(within(done).getByText("Handed over")).toBeInTheDocument();
    expect(within(done).getByText("Concentrate (not gold):").parentElement).toHaveTextContent("3.8 kg");
    expect(within(done).getByText("Gold recovered:").closest("li")).toHaveTextContent("Verified by Farai Ncube");
    expect(done).toHaveTextContent("Handed over by Tatenda Moyo to Farai Ncube");

    const today = await record("cp_today");
    await user.click(within(today).getByRole("button", { name: "Record the start" }));
    await user.click(within(today).getByRole("button", { name: "Record the start" }));
    await waitFor(() => expect(mockApi.runtime.db().cleanProduction.find((c) => c.id === "cp_today")?.started_at).not.toBeNull());
    expect(await within(today).findByText("In progress")).toBeInTheDocument();
  });
});
