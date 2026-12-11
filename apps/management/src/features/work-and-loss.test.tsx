import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/setup";
import { renderApp, signIn } from "../test/utils";

/** additions.md Phase 5: timed tasks (ADD-75), operator change (ADD-76) and loss tracking (ADD-77). */
describe("Timed tasks", () => {
  it("shows a task's time, place and machine and gives a new timed task", async () => {
    renderApp("/shift/crew");
    const user = await signIn("manager");
    const panel = await screen.findByRole("region", { name: "North pit tasks" });
    const grease = (await within(panel).findByText("Grease the EX 01 bucket pins at lunch")).closest("li") as HTMLElement;
    expect(grease).toHaveTextContent("12:00–12:30 · North pit (block B) · EX 01");
    expect(grease.querySelector("[data-timing]")).toBeInTheDocument();

    const form = within(panel).getByRole("form", { name: "Give a task" });
    await user.selectOptions(within(form).getByLabelText("For"), "usr_takudzwa");
    await user.type(within(form).getByLabelText("Task"), "Dig the drainage trench");
    await user.type(within(form).getByLabelText("Where (optional)"), "Wash plant");
    const today = mockApi.runtime.db().today;
    await user.type(within(form).getByLabelText("Starts (optional)"), `${today}T14:00`);
    await user.click(within(form).getByRole("button", { name: "Give task" }));
    expect(await within(form).findByText("Give both the start and the finish, or neither")).toBeInTheDocument();
    await user.type(within(form).getByLabelText("Finishes (optional)"), `${today}T15:00`);
    await user.click(within(form).getByRole("button", { name: "Give task" }));
    await waitFor(() => expect(mockApi.runtime.db().crewTasks.some((t) => t.title === "Dig the drainage trench" && t.location === "Wash plant" && t.starts_at !== null)).toBe(true));
  });
});

describe("Operator change", () => {
  it("hands EX 02 to another operator and keeps both periods", async () => {
    renderApp("/deployments/dep_ex02");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Change operator" }));
    const dialog = await screen.findByRole("dialog", { name: /Change the operator: EX 02/ });
    await user.selectOptions(within(dialog).getByLabelText("New operator"), "usr_takudzwa");
    await user.type(within(dialog).getByLabelText("Why the operator changes"), "Tapiwa felt unwell");
    await user.click(within(dialog).getByRole("button", { name: "Change the operator" }));
    const operators = await screen.findByRole("region", { name: "Operators" });
    expect(within(operators).getByText("Tapiwa Mlambo").closest("li")).toHaveTextContent("at release");
    expect(within(operators).getByText("Takudzwa Banda").closest("li")).toHaveTextContent('"Tapiwa felt unwell"');
    // INV-01/02: the change is its own timeline entry, with its source.
    const timeline = screen.getByRole("list", { name: "Timeline" });
    expect(within(timeline).getByText("Operator changed").closest("li")).toHaveTextContent("Tapiwa Mlambo handed over to Takudzwa Banda");
  });
});

describe("Loss tracking", () => {
  it("shows the recorded cause, owner and fix, and records them on another report", async () => {
    renderApp("/shift/problem-reports");
    const user = await signIn("manager");
    const tyre = (await screen.findByText("TT 02 rear left tyre flat. Kept at base for a tyre change.")).closest("li") as HTMLElement;
    expect(tyre).toHaveTextContent("Puncture from a sharp rock on the north haul road");
    expect(tyre).toHaveTextContent("Farai Ncube");
    expect(tyre).toHaveTextContent("Still open");

    await user.click(within(tyre).getByRole("button", { name: "Change cause and owner" }));
    const form = within(tyre).getByRole("form", { name: /Cause and owner/ });
    await user.clear(within(form).getByLabelText("Recorded cause"));
    await user.type(within(form).getByLabelText("Recorded cause"), "Valve stem sheared");
    await user.click(within(form).getByRole("button", { name: "Save cause and owner" }));
    await waitFor(() => expect(mockApi.runtime.db().problemReports.find((p) => p.id === "prb_tt02_tyre")?.loss?.cause).toBe("Valve stem sheared"));
  });
});
