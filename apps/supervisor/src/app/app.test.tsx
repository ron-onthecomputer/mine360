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

describe("supervisor app", () => {
  it("asks a signed-out user to sign in", async () => {
    renderApp();
    expect(await screen.findByRole("heading", { level: 1, name: "Mine360 Supervisor" })).toBeInTheDocument();
    expect(screen.getByText(/password/i, { selector: "aside p" })).toBeInTheDocument();
  });

  it("shows the navigation in the order of claude.md §6", async () => {
    renderApp();
    await signIn("supervisor");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const names = within(nav).getAllByRole("link").map((link) => link.getAttribute("aria-label") ?? link.textContent);
    expect(names).toEqual(["Shift board", "Attendance", "Deployments", "Cash", "Map", "Site chat", "More"]);
  });

  it("shows the wrong-workspace screen to a user from another app", async () => {
    renderApp();
    await signIn("pm");
    expect(await screen.findByRole("heading", { name: "This is the Supervisor app" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Mine360/ })).toHaveAttribute("href", expect.stringMatching(/^http/));
  });

  it("shows Page not found inside the app for an unknown path", async () => {
    renderApp("/does-not-exist");
    await signIn("supervisor");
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

  it("sends a storekeeper from the Shift board to the first page they may use", async () => {
    renderApp();
    await signIn("storekeeper");
    expect(await screen.findByRole("heading", { level: 1, name: "Deployments" })).toBeInTheDocument();
  });

  it("lists the More pages", async () => {
    renderApp("/more");
    await signIn("supervisor");
    const main = await screen.findByRole("main");
    expect(await within(main).findByRole("link", { name: "Inspections" })).toBeInTheDocument();
    expect(within(main).getByRole("link", { name: "Delay notes" })).toBeInTheDocument();
    expect(within(main).getByRole("link", { name: "Problem reports" })).toBeInTheDocument();
    expect(within(main).getByRole("link", { name: "Corrections" })).toBeInTheDocument();
  });
});
