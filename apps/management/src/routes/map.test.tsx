import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { Providers } from "../app/providers";
import { routes } from "../app/routes";

describe("management Live Map", () => {
  it("shows every machine on the site from the simulated GPS feed, labelled as simulated", { timeout: 20_000 }, async () => {
    const router = createMemoryRouter(routes, { initialEntries: ["/map"] });
    render(
      <Providers>
        <RouterProvider router={router} />
      </Providers>,
    );
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Phone or email", {}, { timeout: 10_000 }), "manager");
    await user.type(screen.getByLabelText("Password"), "demo");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Live Map" }, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.getByText("Simulated GPS – demo data")).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "Machines on the map" }, { timeout: 10_000 });
    await waitFor(() => expect(within(list).getAllByRole("button")).toHaveLength(6), { timeout: 10_000 });

    await user.click(within(list).getByRole("button", { name: /TT 01/ }));
    const panel = await screen.findByRole("region", { name: "TT 01" }, { timeout: 10_000 });
    expect(within(panel).getByRole("link", { name: /Open deployment/ })).toHaveAttribute(
      "href",
      "/equipment/shift-work?deployment=dep_fl01",
    );
  });
});
