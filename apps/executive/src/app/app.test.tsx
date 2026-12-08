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
    await within(nav).findByRole("link", { name: "Decisions (4)" });
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["Summary", "Decisions (4)", "Machines", "Cash", "Plan and forecast", "Problems"]);
  });

  it("sends a Site manager to Management (the wrong-workspace screen)", async () => {
    renderApp();
    await signIn("manager");
    expect(await screen.findByRole("heading", { level: 1, name: "This is the Executive app" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Mine360 Management" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
  });
});
