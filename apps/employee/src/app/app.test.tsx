import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { Providers } from "./providers";
import { routes } from "./routes";

function renderApp(path = "/") {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <Providers>
      <RouterProvider router={router} />
    </Providers>,
  );
  return router;
}

async function signIn(alias: string) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Phone or email"), alias);
  await user.type(screen.getByLabelText("Password"), "demo");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  return user;
}

describe("employee app", () => {
  it("asks a signed-out user to sign in", async () => {
    renderApp();
    expect(await screen.findByRole("heading", { level: 1, name: "Mine360 Employee" })).toBeInTheDocument();
    expect(screen.getByText(/password/i, { selector: "aside p" })).toBeInTheDocument();
  });

  it("shows the navigation in the order of claude.md §6", async () => {
    renderApp();
    await signIn("employee");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const names = within(nav).getAllByRole("link").map((link) => link.getAttribute("aria-label") ?? link.textContent);
    expect(names).toEqual(["Today", "My work", "Requests", "Report problem", "History", "My pay", "Site chat"]);
  });

  it("shows the wrong-workspace screen to a user from another app", async () => {
    renderApp();
    await signIn("farai");
    expect(await screen.findByRole("heading", { name: "This is the Employee app" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Mine360/ })).toHaveAttribute("href", expect.stringMatching(/^http/));
  });

  it("shows Page not found inside the app for an unknown path", async () => {
    renderApp("/does-not-exist");
    await signIn("employee");
    expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to start" })).toHaveAttribute("href", "/");
  });

  it("lets the user switch to the dark theme", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: /change theme/i }));
    await user.click(await screen.findByRole("menuitemradio", { name: /dark/i }));
    expect(document.documentElement).toHaveClass("dark");
  });
});
