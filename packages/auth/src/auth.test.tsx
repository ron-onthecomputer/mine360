import { expireSession } from "@mine360/api-client";
import type { Me } from "@mine360/schemas";
import { ThemeProvider } from "@mine360/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { ProtectedRoute, RequirePermission } from "./components";
import { LoginPage } from "./login-page";
import { hasPermission } from "./permissions";
import { resetSessionForTests, useSignOut } from "./session";
import { SessionProvider } from "./session-provider";
import { MOCK_API_URL, server } from "./test/setup";
import { WORKSPACES, workspaceForRole, type WorkspaceId } from "./workspaces";

/** A section-scoped user (ADD-37: only employees are; every Site manager is site-wide). */
const farai: Me = {
  id: "usr_tinashe",
  name: "Tinashe Dube",
  role: "employee",
  permissions: ["deployment.release", "attendance.mark"],
  section_ids: ["sec_north"],
  tenant_id: "ten_riverbed",
  site_id: "site_riverbed",
};

function SignOutButton() {
  const signOut = useSignOut();
  return <button onClick={() => void signOut()}>Sign out</button>;
}

function renderApp(workspace: WorkspaceId, path = "/") {
  const router = createMemoryRouter(
    [
      { path: "/login", element: <LoginPage workspace={workspace} demoHint /> },
      {
        element: <ProtectedRoute workspace={workspace} />,
        children: [
          {
            path: "/",
            element: (
              <>
                <h1>Home</h1>
                <RequirePermission perm="deployment.release" sectionId="sec_north">
                  <button>Release</button>
                </RequirePermission>
                <RequirePermission perm="deployment.release" sectionId="sec_south">
                  {(allowed) => <button disabled={!allowed}>Release in South pit</button>}
                </RequirePermission>
                <RequirePermission perm="shift.target" fallback={<p>Targets are for the Site manager</p>}>
                  <button>Set targets</button>
                </RequirePermission>
                <SignOutButton />
              </>
            ),
          },
          { path: "/attendance", element: <h1>Attendance</h1> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } } });
  render(
    <ThemeProvider defaultTheme="light">
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <RouterProvider router={router} />
        </SessionProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return router;
}

async function signIn(identifier: string, password = "demo") {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Phone or email"), identifier);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  return user;
}

describe("hasPermission", () => {
  it("checks the permission and the section scope", () => {
    expect(hasPermission(farai, "deployment.release")).toBe(true);
    expect(hasPermission(farai, "deployment.release", "sec_north")).toBe(true);
    expect(hasPermission(farai, "deployment.release", "sec_south")).toBe(false);
    expect(hasPermission(farai, "cash.approve")).toBe(false);
    expect(hasPermission(farai, ["cash.approve", "attendance.mark"])).toBe(true);
    expect(hasPermission({ ...farai, role: "site_manager" }, "deployment.release", "sec_south")).toBe(true);
    expect(hasPermission(null, "deployment.release")).toBe(false);
  });

  it("maps every role to one app", () => {
    expect(workspaceForRole("employee").id).toBe("employee");
    // ADD-37: the Supervisor app is retired; these roles all work in Management.
    expect(workspaceForRole("storekeeper").id).toBe("management");
    expect(workspaceForRole("cashier").id).toBe("management");
    expect(workspaceForRole("boss").id).toBe("executive"); // ADD-59
    expect(workspaceForRole("site_manager").id).toBe("management");
    expect(workspaceForRole("platform_admin").id).toBe("admin");
  });
});

describe("login and protected routes", () => {
  it("sends a signed-out user to the login page, then back to where they were going", async () => {
    const router = renderApp("management", "/attendance");
    expect(await screen.findByRole("heading", { name: "Mine360 Management" })).toBeInTheDocument();
    expect(router.state.location.search).toBe("?next=%2Fattendance");
    await signIn("farai");
    expect(await screen.findByRole("heading", { name: "Attendance" })).toBeInTheDocument();
  });

  it("shows the server's error on the form for a wrong password", async () => {
    renderApp("management");
    await signIn("farai", "wrong");
    expect(await screen.findByText("Wrong phone/email or password")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
  });

  it("validates the form before sending", async () => {
    renderApp("management");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter your phone number or email")).toBeInTheDocument();
    expect(screen.getByText("Enter your password")).toBeInTheDocument();
  });

  it("hides or disables actions by permission and section (INV-20)", async () => {
    renderApp("management");
    await signIn("storekeeper");
    expect(await screen.findByRole("heading", { name: "Home" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Release" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Release in South pit" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Set targets" })).not.toBeInTheDocument();
    expect(screen.getByText("Targets are for the Site manager")).toBeInTheDocument();
  });

  it("lets a Site manager act in every section (ADD-37)", async () => {
    renderApp("management");
    await signIn("farai");
    expect(await screen.findByRole("button", { name: "Release" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Release in South pit" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Set targets" })).toBeInTheDocument();
  });

  it("shows the wrong-workspace screen with a link to the right app", async () => {
    renderApp("management");
    await signIn("employee");
    expect(await screen.findByRole("heading", { name: "This is the Management app" })).toBeInTheDocument();
    expect(screen.getByText(/Tinashe Dube/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Mine360 Employee/ })).toHaveAttribute("href", WORKSPACES.employee.url);
  });

  it("signs out, and returns to login when the session cannot be refreshed", async () => {
    renderApp("management");
    await signIn("farai");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByLabelText("Phone or email")).toBeInTheDocument();

    await signIn("farai");
    await screen.findByRole("heading", { name: "Home" });
    act(() => expireSession());
    await waitFor(() => expect(screen.getByLabelText("Phone or email")).toBeInTheDocument());
  });
});

describe("session restore without a connection", () => {
  it("keeps the user (reconnecting) when the refresh gets no answer, then signs in when the signal returns", async () => {
    // Sign in once so the refresh cookie exists, then start a new page load.
    renderApp("management", "/login");
    await signIn("farai");
    expect(await screen.findByRole("heading", { name: "Home" })).toBeInTheDocument();
    cleanup();
    resetSessionForTests();

    server.use(http.post(`${MOCK_API_URL}/auth/refresh`, () => HttpResponse.error(), { once: true }));
    renderApp("management");
    expect(await screen.findByText(/No connection — you will be signed in again/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Phone or email")).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(await screen.findByRole("heading", { name: "Home" })).toBeInTheDocument();
  });

  it("still signs out when the server answers that the session is over (401)", async () => {
    server.use(
      http.post(`${MOCK_API_URL}/auth/refresh`, () =>
        HttpResponse.json({ type: "about:blank", title: "Unauthenticated", status: 401, code: "UNAUTHENTICATED", detail: "Sign in again." }, { status: 401 }),
      ),
    );
    renderApp("management");
    expect(await screen.findByLabelText("Phone or email")).toBeInTheDocument();
  });
});
