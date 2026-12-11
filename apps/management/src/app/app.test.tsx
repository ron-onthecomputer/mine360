import { render, screen, waitFor, within } from "@testing-library/react";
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

describe("management app", () => {
  it("asks a signed-out user to sign in", async () => {
    renderApp();
    expect(await screen.findByRole("heading", { level: 1, name: "Mine360 Management" })).toBeInTheDocument();
    expect(screen.getByText(/password/i, { selector: "aside p" })).toBeInTheDocument();
  });

  it("groups the navigation in the order of the day (ADD-84)", async () => {
    renderApp();
    await signIn("manager");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const names = within(nav).getAllByRole("link").map((link) => link.getAttribute("aria-label") ?? link.textContent);
    expect(names).toEqual(["Overview", "Plans", "Today's Work", "Expenses", "Authority Metrics", "Cameras", "GPS & Locations", "Reports", "Setup", "Attention Centre"]);
  });

  it("keeps old addresses working: the group owning the page is active and lists its pages (ADD-84)", async () => {
    renderApp("/fuel/requests");
    await signIn("manager");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Authority Metrics" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Today's Work" })).not.toHaveAttribute("aria-current");
    const bar = screen.getByRole("navigation", { name: "Authority Metrics pages" });
    expect(within(bar).getAllByRole("link").map((l) => l.textContent)).toEqual(["Fuel requests", "Crew requests"]);
  });

  it("gives the Fuel Controller and the cashier only their pages (ADD-37)", async () => {
    renderApp();
    await signIn("storekeeper");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const names = within(nav).getAllByRole("link").map((link) => link.getAttribute("aria-label") ?? link.textContent);
    // additions.md §L: the Fuel Controller also keeps the kitchen stores (Plans › Kitchen, Expenses › Kitchen costs).
    expect(names).toEqual(["Plans", "Today's Work", "Expenses", "Authority Metrics", "Reports", "Setup"]);
    // Without the Overview, the Fuel Controller lands on Fuel, not on a Shift tab.
    expect(await screen.findByRole("heading", { level: 1, name: "Fuel" })).toBeInTheDocument();
  });

  it("lands the cashier on Cash (ADD-37)", async () => {
    renderApp();
    await signIn("cashier");
    expect(await screen.findByRole("heading", { level: 1, name: "Cash" })).toBeInTheDocument();
  });

  it("shows the wrong-workspace screen to a user from another app", async () => {
    renderApp();
    await signIn("employee");
    expect(await screen.findByRole("heading", { name: "This is the Management app" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Mine360/ })).toHaveAttribute("href", expect.stringMatching(/^http/));
  });

  it("shows Page not found inside the app for an unknown path", async () => {
    renderApp("/does-not-exist");
    await signIn("manager");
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

  it("sends the Boss to the Executive portal (ADD-59)", async () => {
    renderApp();
    await signIn("boss");
    expect(await screen.findByRole("heading", { level: 1, name: "This is the Management app" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Mine360 Executive" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
  });

  it("opens Equipment on the Register tab, with the other tabs beside it", async () => {
    renderApp("/equipment");
    await signIn("manager");
    const tabs = await screen.findByRole("navigation", { name: "Equipment sections" });
    expect(within(tabs).getAllByRole("link").map((link) => link.textContent)).toEqual(["Register", "Allocations", "Shift work", "Reports"]);
    expect(await screen.findByRole("table", { name: "Machine register" })).toBeInTheDocument();
  });

  it("lists notifications under the bell and acknowledges one", async () => {
    renderApp();
    const user = await signIn("manager");
    await user.click(await screen.findByRole("button", { name: /Notifications, \d+ not acknowledged/ }));
    const button = (await screen.findAllByRole("button", { name: /^Acknowledge:/ }))[0];
    if (!button) throw new Error("No notification to acknowledge");
    const label = button.getAttribute("aria-label");
    await user.click(button);
    await waitFor(() => expect(screen.queryByRole("button", { name: label ?? "" })).not.toBeInTheDocument());
  });
});
