import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, revoke, signIn } from "../../test/utils";

describe("Project control", () => {
  it("lets the PM set the shift and section targets; supervisors plan (ADD-15, ADD-17)", async () => {
    renderApp("/project-control");
    const user = await signIn("manager");
    expect(screen.queryByRole("form", { name: "Plan a shift" })).not.toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Planned shifts" });
    const todayRow = (await within(table).findByText(/Wash plant feed/)).closest("tr") as HTMLElement;
    expect(todayRow).toHaveTextContent("Farai Ncube");
    await user.click(within(todayRow).getByRole("button", { name: "Set targets" }));
    const form = await screen.findByRole("form", { name: /^Targets for/ });
    const north = within(form).getByLabelText("North pit (t)");
    await user.clear(north);
    await user.type(north, "abc");
    await user.click(within(form).getByRole("button", { name: "Save targets" }));
    expect(await within(form).findByText("Enter tonnes, e.g. 600")).toBeInTheDocument();
    await user.clear(north);
    await user.type(north, "650");
    await user.click(within(form).getByRole("button", { name: "Save targets" }));
    const shift = () => mockApi.runtime.db().shifts.find((s) => s.notes?.includes("Wash plant feed"));
    await waitFor(() => expect(shift()?.section_targets.find((t) => t.section_id === "sec_north")?.target_t).toBe(650));
    expect(shift()?.targets_set_by_name).toBe("Tatenda Moyo");
  });

  it("shows the shift list without target buttons to a role without shift.target (INV-20)", async () => {
    revoke("site_manager", "shift.target");
    renderApp("/project-control");
    await signIn("manager");
    await screen.findByRole("table", { name: "Planned shifts" });
    expect(screen.queryByRole("button", { name: "Set targets" })).not.toBeInTheDocument();
  });
});
