import type { Permission, Role } from "@mine360/schemas";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { Providers } from "../app/providers";
import { routes } from "../app/routes";
import { mockApi } from "./setup";

export const MOCK_API = "http://mock.test/api/v1";

/** Renders the whole management app at a path, inside its providers. */
export function renderApp(path = "/") {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <Providers>
      <RouterProvider router={router} />
    </Providers>,
  );
  return router;
}

/** Signs in a demo user (password "demo") through the real login form. */
export async function signIn(alias: string) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Phone or email"), alias);
  await user.type(screen.getByLabelText("Password"), "demo");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  return user;
}

/** Simulates the browser going on- or offline. */
export function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  act(() => {
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
}

/**
 * ADD-59: the Boss works in the Executive portal. Tests that need a read-only role, or a decision
 * the Boss makes by default, change the Site manager's permissions in the site settings (CQ-43).
 */
export function setPermissions(role: Role, change: (permissions: Permission[]) => Permission[]) {
  const settings = mockApi.runtime.db().settings;
  settings.role_permissions[role] = change([...settings.role_permissions[role]]);
}
export const grant = (role: Role, ...permissions: Permission[]) => setPermissions(role, (p) => [...p, ...permissions]);
export const revoke = (role: Role, ...permissions: Permission[]) => setPermissions(role, (p) => p.filter((x) => !permissions.includes(x)));
