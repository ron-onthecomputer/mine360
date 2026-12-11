import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, revoke, setOnline, signIn } from "../../test/utils";
import { weekOf } from "./lib/week";

/** Phase 4 of addons-4.md: Production plan › Daily plan (ADD-43, ADD-44, ADD-51, ADD-52). */
const section = async (name: string) => (await screen.findByRole("heading", { level: 2, name })).closest("section") as HTMLElement;
const today = () => mockApi.runtime.db().today;

afterEach(() => setOnline(true));

describe("Daily plan", () => {
  it("shows the gradings, the day's fuel and tonnes with the server's totals, and the week as the sum of its days", async () => {
    revoke("site_manager", "shift.plan");
    renderApp("/production");
    await signIn("manager");
    // ADD-84: the ore day plan sits under Plans; the group bar lists its pages.
    expect(within(await screen.findByRole("navigation", { name: "Plans pages" })).getByRole("link", { name: "Ore day plan" })).toBeInTheDocument();
    const grading = await section("Ore grading");
    const north = within(grading).getByRole("cell", { name: "North pit (block B)" }).closest("tr") as HTMLElement;
    expect(north).toHaveTextContent("High grade");
    expect(north).toHaveTextContent("0.08");
    expect(north).toHaveTextContent("Dr Rudo Chari");

    const plan = await section("Day plan");
    expect(within(plan).getByText("Planned stockpile").parentElement?.parentElement).toHaveTextContent("900 t");
    expect(within(plan).getByText("Expected gold (t × g/t)").parentElement?.parentElement).toHaveTextContent("60 g");
    expect(within(plan).getByText("Planned (t/L)").nextElementSibling).toHaveTextContent("2.05");
    expect(within(plan).getByText("Site baseline (t/L)").nextElementSibling).toHaveTextContent("2");
    const fuel = within(plan).getByRole("table", { name: "Fuel, oil and grease per machine" });
    expect(within(fuel).getByRole("cell", { name: "WP 01" }).closest("tr")).toHaveTextContent("Wash plant");
    expect(within(fuel).getByText("Day total").closest("tr")).toHaveTextContent("440");
    // Planned, forecast and measured stay apart, each labelled (INV-11).
    expect(within(plan).getAllByText("Forecast · Estimate").length).toBeGreaterThan(0);
    expect(within(plan).getAllByText("Measured").length).toBeGreaterThan(0);

    const week = await section("This week");
    // The week is the sum of its days: today's 440 L plus the history days that fall in this week.
    const { from, to } = weekOf(today());
    const weekLitres = mockApi.runtime
      .db()
      .dailyPlans.filter((p) => p.date >= from && p.date <= to)
      .reduce((sum, p) => sum + p.fuel_lines.reduce((s, l) => s + l.fuel_l, 0), 0);
    expect(within(week).getByText("Week").closest("tr")).toHaveTextContent(weekLitres.toLocaleString("en-ZW"));
    // A role without shift.plan watches: no planning buttons (INV-20).
    expect(screen.queryByRole("button", { name: /Enter a grading|Change the plan/ })).not.toBeInTheDocument();
  });

  it("lets a Site manager enter the geologist's grading", async () => {
    renderApp("/production");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Enter a grading" }));
    const form = screen.getByRole("form", { name: "Enter an ore grading" });
    await user.selectOptions(within(form).getByLabelText("Work area"), "gf_south_pit");
    await user.selectOptions(within(form).getByLabelText("Grade"), "high");
    await user.type(within(form).getByLabelText("Geologist"), "Dr Rudo Chari");
    await user.type(within(form).getByLabelText("Expected gold (g/t)"), "0.06");
    await user.click(within(form).getByRole("button", { name: "Save grading" }));
    expect(await within(form).findByText("Enter the sand %")).toBeInTheDocument();
    await user.type(within(form).getByLabelText("Sand (%)"), "55");
    await user.click(within(form).getByRole("button", { name: "Save grading" }));
    await waitFor(() =>
      expect(mockApi.runtime.db().oreGradings.at(-1)).toMatchObject({ work_area: { id: "gf_south_pit" }, label: "high", grade_g_per_t: 0.06, rock_pct: 45 }),
    );
    const grading = await section("Ore grading");
    expect(await within(grading).findByText("Replaced gradings (1)")).toBeInTheDocument();
  });

  it("lets a Site manager change the day's plan with a labelled Preview of tonnes from the litres", async () => {
    renderApp("/production");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Change the plan" }));
    const form = screen.getByRole("form", { name: "Plan the day" });
    expect(within(form).getByText(/440 L of fuel × 2 t\/L baseline ≈ 880 t\. An estimate, not saved\./)).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Remove machine line 8" })); // GEN 01
    expect(within(form).getByText(/420 L of fuel × 2 t\/L baseline ≈ 840 t/)).toBeInTheDocument();
    const tonnes = within(form).getAllByLabelText("Planned (t)")[1] as HTMLInputElement;
    await user.clear(tonnes);
    await user.type(tonnes, "240");
    await user.click(within(form).getByRole("button", { name: "Save day plan" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Plan the day" })).not.toBeInTheDocument());
    const saved = mockApi.runtime.db().dailyPlans.find((p) => p.date === today());
    expect(saved?.fuel_lines).toHaveLength(7);
    expect(saved?.area_lines).toEqual([
      { work_area_id: "gf_north_pit", planned_t: 600 },
      { work_area_id: "gf_south_pit", planned_t: 240 },
    ]);
    expect(saved?.set_by_name).toBe("Tatenda Moyo");
  });

  it("needs a connection to save a grading (INV-23)", async () => {
    renderApp("/production");
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: "Enter a grading" }));
    setOnline(false);
    const form = screen.getByRole("form", { name: "Enter an ore grading" });
    expect(within(form).getByRole("button", { name: "Needs connection" })).toBeDisabled();
  });
});
