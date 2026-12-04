import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DemoResetCard } from "./demo-reset-card";

/** Stands in for the browser mock's controls (window.__mine360Mocks). */
const setMockControls = (controls: { reset: (scenario?: string) => void } | undefined) =>
  controls ? Reflect.set(window, "__mine360Mocks", controls) : Reflect.deleteProperty(window, "__mine360Mocks");

afterEach(() => {
  setMockControls(undefined);
  sessionStorage.clear();
  document.querySelectorAll("iframe").forEach((f) => f.remove());
});

/** What a reset app frame posts to its parent (packages/mocks/src/browser.ts). */
const confirmFrom = (origin: string, scenario: string) =>
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { origin, data: { type: "mine360:mock-reset", scenario, origin } }));
  });

describe("Demo reset (mock mode only)", () => {
  it("is not shown without the mock API", () => {
    render(<DemoResetCard />);
    expect(screen.queryByRole("region", { name: "Demo data" })).not.toBeInTheDocument();
  });

  it("resets the other three apps in hidden frames, then this app, after a confirmation", async () => {
    const reset = vi.fn();
    setMockControls({ reset });
    const user = userEvent.setup();
    render(<DemoResetCard />);
    const card = screen.getByRole("region", { name: "Demo data" });
    await user.click(within(card).getByRole("radio", { name: /Fresh day/ }));
    await user.click(within(card).getByRole("button", { name: "Reset demo data" }));

    const dialog = await screen.findByRole("dialog", { name: "Reset the demo data?" });
    expect(dialog).toHaveTextContent("All four apps on this browser go back to “Fresh day”");
    await user.click(within(dialog).getByRole("button", { name: "Reset all four apps" }));

    const frames = [...document.querySelectorAll("iframe")];
    expect(frames.map((f) => f.src).sort()).toEqual([
      "http://localhost:5171/login?mock-reset=fresh-day",
      "http://localhost:5172/login?mock-reset=fresh-day",
      "http://localhost:5173/login?mock-reset=fresh-day",
    ]);
    expect(frames.every((f) => f.hidden)).toBe(true);
    expect(within(card).getByRole("list", { name: "Reset progress" })).toHaveTextContent("Employee resetting…");
    expect(reset).not.toHaveBeenCalled();

    confirmFrom("http://localhost:5999", "fresh-day"); // another origin: ignored
    confirmFrom("http://localhost:5171", "fresh-day");
    confirmFrom("http://localhost:5172", "fresh-day");
    expect(reset).not.toHaveBeenCalled();
    confirmFrom("http://localhost:5173", "fresh-day");

    await waitFor(() => expect(reset).toHaveBeenCalledWith("fresh-day"));
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    expect(JSON.parse(sessionStorage.getItem("mine360-demo-reset-result") ?? "{}")).toEqual({
      employee: "done",
      supervisor: "done",
      management: "done",
      admin: "done",
    });
  });

  it("shows the result of the reset after the page reloaded", () => {
    setMockControls({ reset: vi.fn() });
    sessionStorage.setItem("mine360-demo-reset-result", JSON.stringify({ employee: "done", supervisor: "failed", management: "done", admin: "done" }));
    render(<DemoResetCard />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Demo data reset");
    expect(alert).toHaveTextContent("Supervisor");
    expect(alert).toHaveTextContent("not reached");
    expect(sessionStorage.getItem("mine360-demo-reset-result")).toBeNull();
  });
});
