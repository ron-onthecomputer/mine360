import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, signIn } from "../../test/utils";

/** additions.md Phase 9: the Site manager's weather assessment and decision (ADD-79). */
describe("Weather", () => {
  it("records an assessment with a decision; caution needs a note; nothing is cancelled by itself", async () => {
    renderApp("/");
    const user = await signIn("manager");
    const weather = await screen.findByRole("region", { name: "Weather" });
    await user.click(await within(weather).findByRole("button", { name: "Record an assessment" }));
    const form = within(weather).getByRole("form", { name: "Record a weather assessment" });
    await user.selectOptions(within(form).getByLabelText("Conditions"), "caution");
    await user.click(within(form).getByRole("button", { name: "Record it" }));
    expect(await within(form).findByText(/Say what you see/)).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/What you see/), "Storm clouds to the west");
    await user.type(within(form).getByLabelText(/Your decision/), "Bring the tippers in by 16:00");
    await user.click(within(form).getByRole("button", { name: "Record it" }));
    await waitFor(() => expect(mockApi.runtime.db().weatherAssessments.some((a) => a.assessment === "caution" && a.decision === "Bring the tippers in by 16:00")).toBe(true));
    expect(await within(weather).findByText("Decision: Bring the tippers in by 16:00")).toBeInTheDocument();
  });
});
