import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it } from "vitest";
import { server } from "../../test/setup";
import { MOCK_API, renderApp, signIn } from "../../test/utils";

async function openBoard() {
  renderApp("/shift");
  await signIn("farai");
  await screen.findByRole("heading", { level: 1, name: "Shift board" });
}

const card = async (code: string) => (await screen.findByRole("heading", { level: 3, name: code })).closest("[data-slot=card]") as HTMLElement;

describe("Shift board", () => {
  it("shows today's shift for every section (ADD-37: the Site manager is site-wide)", async () => {
    await openBoard();
    expect(await screen.findByRole("heading", { level: 2, name: "North pit" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "South pit" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 3, name: "EX 01" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 3, name: "EX 02" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Shift plan" })).getByText("Farai Ncube")).toBeInTheDocument(); // planned by (ADD-15)
    expect(screen.getByText("Target · North pit")).toBeInTheDocument(); // the PM's section target (ADD-17)
    expect(screen.getByRole("link", { name: "Release a machine" })).toHaveAttribute("href", "/deployments/release");
  });

  it("shows released and departed as separate times, each with every source (INV-01, INV-02)", async () => {
    await openBoard();
    const ex01 = await card("EX 01");
    expect(within(ex01).getByText("Returned")).toBeInTheDocument();
    expect(await within(ex01).findByText("07:00")).toBeInTheDocument();
    const times = within(ex01).getByText("Released", { selector: "dt" }).closest("dl") as HTMLElement;
    expect(within(times).getByText("07:18")).toBeInTheDocument();
    expect(within(times).getByText("07:20")).toBeInTheDocument();
    // One camera departure and one manual departure: two badges, never merged.
    expect(within(times).getByText("Camera").closest("[data-slot=badge]")).toHaveAttribute("data-source", "camera");
    expect(within(times).getAllByText("Manual · by Farai Ncube")).toHaveLength(2); // release + manual departure
    expect(within(ex01).getByText("Done: back at base")).toBeInTheDocument();
  });

  it("shows the next expected action for a released machine", async () => {
    await openBoard();
    const fl01 = await card("FL 01");
    expect(within(fl01).getByText("Released")).toBeInTheDocument();
    expect(await within(fl01).findByText("Not departed yet")).toBeInTheDocument();
    expect(within(fl01).getByText("Record the departure")).toBeInTheDocument();
    expect(within(fl01).getByText("With TT 01 (truck)")).toBeInTheDocument();
  });

  it("explains a SECTION_FORBIDDEN answer clearly", async () => {
    server.use(
      http.get(`${MOCK_API}/deployments`, () =>
        HttpResponse.json(
          { type: "about:blank", title: "Outside your sections", status: 403, code: "SECTION_FORBIDDEN", detail: "South pit is not one of your sections (North pit)." },
          { status: 403 },
        ),
      ),
    );
    await openBoard();
    expect(await screen.findByText("Outside your sections")).toBeInTheDocument();
    expect(screen.getByText(/South pit is not one of your sections/)).toBeInTheDocument();
    server.resetHandlers();
  });
});
