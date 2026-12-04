import { render, screen } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { RouteError } from "./route-error";

function Boom({ message }: { message: string }): never {
  throw new Error(message);
}

function renderAt(message: string) {
  const router = createMemoryRouter(
    [
      {
        element: (
          <div>
            <nav aria-label="Main">Shell navigation</nav>
            <Outlet />
          </div>
        ),
        children: [{ path: "/", element: <Boom message={message} />, errorElement: <RouteError variant="inline" /> }],
      },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);
}

describe("RouteError", () => {
  it("shows a page error inside the shell, so the navigation stays usable", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderAt("Cannot read properties of undefined");
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    const region = screen.getByRole("region", { name: "Page error" });
    expect(region).toHaveTextContent("This page could not be shown");
    expect(region).toHaveTextContent("Cannot read properties of undefined");
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to start" })).toHaveAttribute("href", "/");
    log.mockRestore();
  });

  it("explains a missing route chunk as an available update", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderAt("Failed to fetch dynamically imported module: /assets/cash-1a2b.js");
    expect(screen.getByText("Update available")).toBeInTheDocument();
    expect(screen.getByText(/A newer version of Mine360 is available/)).toBeInTheDocument();
    log.mockRestore();
  });
});
