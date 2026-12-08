import { login, setAccessToken } from "@mine360/api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { LiveMapScreen, type LiveMapScreenProps } from "./live-map-screen";

async function signIn(alias: string) {
  const { access_token } = await login({ phone_or_email: alias, password: "demo" });
  setAccessToken(access_token);
}

function renderScreen(props: Partial<LiveMapScreenProps> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: "/map",
        element: (
          <LiveMapScreen
            siteId="site_riverbed"
            title="Live Map"
            description="Where every machine is now."
            deploymentHref={(id) => `/deployments/${id}`}
            simulated
            webgl={false}
            {...props}
          />
        ),
      },
    ],
    { initialEntries: ["/map"] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const machineList = () => screen.findByRole("list", { name: "Machines on the map" });
const codes = (list: HTMLElement) => within(list).getAllByRole("button").map((b) => b.querySelector(".font-mono")?.firstChild?.textContent);

describe("LiveMapScreen", () => {
  it("shows the whole site from the simulated feed, labelled as simulated", async () => {
    await signIn("manager");
    renderScreen();
    const list = await machineList();
    await waitFor(() => expect(codes(list)).toEqual(["EX 01", "EX 02", "FL 01", "TT 01", "TT 02", "TT 03"]), { timeout: 10_000 });
    expect(screen.getByText("Simulated GPS – demo data")).toBeInTheDocument();
    await screen.findByText("Live");
    // INV-14: the silent tracker is a device problem, stated without blame.
    expect(screen.getByText("No GPS signal from 1 machine")).toBeInTheDocument();
    expect(screen.getByText(/TT 03 \(last seen 4\d min ago\)/)).toBeInTheDocument();
    // No WebGL in jsdom: the list stays usable.
    expect(screen.getByText("The map cannot be drawn on this device")).toBeInTheDocument();
  });

  it("opens the side panel with state, operator, fuel estimate (EstimateBadge) and deployment link", async () => {
    await signIn("manager");
    const router = renderScreen();
    const user = userEvent.setup();
    const list = await machineList();
    await user.click(await within(list).findByRole("button", { name: /FL 01/ }));

    const panel = await screen.findByRole("region", { name: "FL 01" });
    expect(within(panel).getByRole("heading", { name: "FL 01" })).toBeInTheDocument();
    expect(within(panel).getByText("Tafadzwa Chirwa")).toBeInTheDocument();
    expect(within(panel).getByText(/^for /)).toBeInTheDocument();
    expect(router.state.location.search).toContain("vehicle=eq_fl01");

    // INV-11: the fuel figure is an estimate with its kind and unit, never a bare number.
    const fuelRow = within(panel).getByText("Fuel left at return (L)").closest("div") as HTMLElement;
    await waitFor(() => expect(within(fuelRow).getAllByText("Expected").length).toBeGreaterThan(0), { timeout: 10_000 });
    expect(within(fuelRow).getAllByText(/\d\s?L$/).length).toBeGreaterThan(0);

    expect(within(panel).getByRole("link", { name: /Open deployment/ })).toHaveAttribute("href", "/deployments/dep_fl01");
  });

  it("says plainly when a machine has no active deployment (no zero fuel)", async () => {
    await signIn("manager");
    renderScreen();
    const user = userEvent.setup();
    await user.click(await within(await machineList()).findByRole("button", { name: /EX 01/ }));
    expect(await screen.findByText("Not available — no active deployment")).toBeInTheDocument();
    expect(screen.getByText("No active deployment today")).toBeInTheDocument();
  });

  it("limits a supervisor to machines deployed in their sections", async () => {
    await signIn("farai");
    renderScreen({ sectionIds: ["sec_north"] });
    const list = await machineList();
    await waitFor(() => expect(codes(list)).toEqual(["EX 01", "FL 01", "TT 01", "TT 02"]), { timeout: 10_000 });
  });

  it("filters by machine type and state", async () => {
    await signIn("manager");
    renderScreen();
    const user = userEvent.setup();
    const list = await machineList();
    await waitFor(() => expect(codes(list)).toHaveLength(6), { timeout: 10_000 });

    const types = screen.getByRole("group", { name: "Type" });
    const states = screen.getByRole("group", { name: "State" });
    await user.click(within(types).getByRole("button", { name: /^Tipper/ }));
    expect(within(types).getByRole("button", { name: /^Tipper/ })).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(codes(list)).toEqual(["EX 01", "EX 02", "FL 01"]), { timeout: 10_000 });

    await user.click(within(states).getByRole("button", { name: /^No signal/ }));
    await user.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => expect(codes(list)).toHaveLength(6), { timeout: 10_000 });
  });
});
