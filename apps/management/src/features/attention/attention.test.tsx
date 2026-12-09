import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi } from "../../test/setup";
import { renderApp, signIn } from "../../test/utils";
import { attentionCategory, attentionSubject } from "./lib/categories";

afterEach(() => vi.restoreAllMocks());

async function openTable() {
  renderApp("/attention");
  const user = await signIn("manager");
  const table = await screen.findByRole("table", { name: "Problems that need attention" });
  await waitFor(() => expect(within(table).getAllByRole("row").length).toBeGreaterThan(1));
  return { user, table };
}

function bodyRows(table: HTMLElement) {
  return within(table).getAllByRole("row").slice(1);
}

describe("Attention Centre", () => {
  it("lists every open problem, critical first, each with its priority as a word and a link to its evidence (SCP-01, SCP-02)", async () => {
    const { table } = await openTable();
    const priorities = bodyRows(table).map((row) => within(row).getByText(/^(Critical|Warning)$/).textContent);
    expect(priorities[0]).toBe("Critical");
    expect(priorities.indexOf("Warning")).toBeGreaterThan(priorities.lastIndexOf("Critical"));
    const breach = within(table).getByText("TT 03 entered the riverbank buffer").closest("tr") as HTMLElement;
    expect(within(breach).getByText(/^TT 03( \/ .+)?$/)).toBeInTheDocument(); // the Equipment / area column
    expect(within(breach).getByRole("link", { name: "Review: TT 03 entered the riverbank buffer" })).toHaveAttribute("href");
  });

  it("filters by priority with the counts and by category", async () => {
    const { user, table } = await openTable();
    const counts = screen.getByRole("group", { name: "Open problems by priority" });
    await user.click(within(counts).getByRole("button", { name: /Critical/ }));
    expect(within(counts).getByRole("button", { name: /Critical/ })).toHaveAttribute("aria-pressed", "true");
    expect(bodyRows(table).every((row) => within(row).queryByText("Warning") === null)).toBe(true);
    await user.click(within(counts).getByRole("button", { name: /Critical/ }));
    await user.selectOptions(screen.getByLabelText("Category"), "fuel");
    for (const row of bodyRows(table)) expect(row).toHaveTextContent("Fuel");
  });

  it("acknowledges an alert through the server and removes it from the table", async () => {
    const { user, table } = await openTable();
    await user.click(within(table).getByRole("button", { name: "Acknowledge: TT 03 entered the riverbank buffer" }));
    await waitFor(() => expect(mockApi.runtime.db().notifications.find((n) => n.id === "ntf_15")?.acked_at).toBeTruthy());
    await waitFor(() => expect(within(table).queryByText("TT 03 entered the riverbank buffer")).not.toBeInTheDocument());
  });

  it("searches across the issue, the machine and the area", async () => {
    const { user, table } = await openTable();
    await user.type(screen.getByLabelText("Search problems"), "TT 02");
    await waitFor(() => expect(bodyRows(table).length).toBeGreaterThan(0));
    for (const row of bodyRows(table)) expect(row).toHaveTextContent("TT 02");
  });

  it("shows a card list with Review in view on phones", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
    );
    renderApp("/attention");
    await signIn("manager");
    const list = await screen.findByRole("list", { name: "Problems that need attention" });
    const first = (await within(list).findAllByRole("listitem"))[0] as HTMLElement;
    expect(first).toHaveAttribute("data-severity", "critical");
    expect(within(first).getByRole("link", { name: /^Review:/ })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("is linked from the Overview's Needs attention strip", async () => {
    renderApp("/");
    await signIn("manager");
    const strip = await screen.findByRole("region", { name: "Needs attention" });
    expect(within(strip).getByRole("link", { name: "Open the Attention Centre" })).toHaveAttribute("href", "/attention");
  });
});

describe("attention display helpers", () => {
  const item = { id: "a", severity: "warning" as const, kind: "breakdown", title: "TT 02 is broken down", detail: "Flat tyre", occurred_at: "2026-12-09T08:00:00Z", section_id: "sec_south" };
  it("groups alert kinds into categories, falling back by name", () => {
    expect(attentionCategory("breakdown")).toBe("machines");
    expect(attentionCategory("fuel_beyond_plan")).toBe("fuel");
    expect(attentionCategory("safety_stop")).toBe("safety");
    expect(attentionCategory("cash_approval_needed")).toBe("cash");
    expect(attentionCategory("something_new")).toBe("other");
  });
  it("names the machines an alert mentions, then its section, else site-wide", () => {
    const machines = [{ code: "TT 02" }, { code: "EX 01" }];
    const sections = [{ id: "sec_south", name: "South pit" }];
    expect(attentionSubject(item, machines, sections)).toBe("TT 02 / South pit");
    expect(attentionSubject({ ...item, title: "Cash waiting", detail: "" }, machines, sections)).toBe("South pit");
    expect(attentionSubject({ ...item, title: "$60 unexplained (South pit)", detail: "", section_id: null }, machines, sections)).toBe("South pit");
    expect(attentionSubject({ ...item, title: "Cash waiting", detail: "", section_id: null }, machines, sections)).toBe("Site-wide");
  });
});
