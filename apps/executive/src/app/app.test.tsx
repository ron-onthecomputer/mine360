import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "../test/utils";

describe("executive app (ADD-59)", () => {
  it("asks a signed-out user to sign in", async () => {
    renderApp();
    expect(await screen.findByRole("heading", { level: 1, name: "Mine360 Executive" })).toBeInTheDocument();
  });

  it("opens the Boss on the Summary, with the decisions waiting counted in the sidebar", async () => {
    renderApp();
    await signIn("boss");
    expect(await screen.findByRole("heading", { level: 1, name: "Summary" })).toBeInTheDocument();
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await within(nav).findByRole("link", { name: "Authority Metrics (4)" });
    // ADD-85: the Executive's navigation.
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Overview", "Plans", "Authority Metrics (4)", "Production", "Expenses", "Equipment", "Cameras", "GPS & Locations", "Reports",
    ]);
  });

  it("orders the Summary by the Executive's questions (ADD-83)", async () => {
    renderApp();
    await signIn("boss");
    await screen.findByRole("region", { name: "Needs your decision" });
    const steps = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(steps).toEqual([
      "1Needs your decision", "2Where Riverbed stands", "3The five plans", "4Where performance is lost", "5Money, fuel and hired equipment", "6Evidence and monitoring",
    ]);
    expect(await screen.findByRole("status", { name: "Data status" })).toHaveTextContent("Cameras:");
    // additions.md Phase 10: steps 4 and 5 come from the records (hire, kitchen, pay, losses).
    const hire = screen.getByRole("region", { name: "Hired equipment" });
    expect(within(hire).getByText("Owed to suppliers (to date)").parentElement).toHaveTextContent("$160.00");
    expect(within(hire).getByText("Hire cost incurred")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Kitchen" })).toHaveTextContent("No price yet for Cabbage");
    expect(within(screen.getByRole("region", { name: "Pay" })).getByText("Waiting for approval").parentElement).toHaveTextContent("1");
    expect(screen.getByRole("region", { name: "Breakdowns, delays and stoppages" })).toHaveTextContent("fix owned by Farai Ncube");
  });

  it("opens read-only Cameras and Reports pages (ADD-85)", async () => {
    renderApp("/cameras");
    await signIn("boss");
    expect(await screen.findByRole("heading", { level: 1, name: "Cameras" })).toBeInTheDocument();
    expect(await screen.findByRole("table", { name: "Cameras at Riverbed" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /edit|add|record/i })).not.toBeInTheDocument();
  });

  it("sends a Site manager to Management (the wrong-workspace screen)", async () => {
    renderApp();
    await signIn("manager");
    expect(await screen.findByRole("heading", { level: 1, name: "This is the Executive app" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Mine360 Management" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
  });
});
