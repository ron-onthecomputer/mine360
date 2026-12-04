import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "../test/utils";

describe("supervisor Map", () => {
  it("shows only machines deployed today in the supervisor's sections", { timeout: 20_000 }, async () => {
    renderApp("/map");
    await signIn("supervisor");
    expect(await screen.findByRole("heading", { level: 1, name: "Map" }, { timeout: 10_000 })).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "Machines on the map" }, { timeout: 10_000 });
    await waitFor(() =>
      expect(within(list).getAllByRole("button").map((b) => b.querySelector(".font-mono")?.firstChild?.textContent)).toEqual([
        "EX 01",
        "FL 01",
        "TT 01",
        "TT 02",
      ]), { timeout: 10_000 });
    // South pit machines (EX 02, TT 03) belong to another supervisor.
    expect(within(list).queryByRole("button", { name: /EX 02/ })).not.toBeInTheDocument();
  });

  it("links a machine to its active deployment", { timeout: 20_000 }, async () => {
    const router = renderApp("/map?vehicle=eq_fl01");
    await signIn("supervisor");
    const panel = await screen.findByRole("region", { name: "FL 01" }, { timeout: 10_000 });
    expect(within(panel).getByRole("link", { name: /Open deployment/ })).toHaveAttribute("href", "/deployments/dep_fl01");
    expect(router.state.location.search).toBe("?vehicle=eq_fl01");
  });
});
