import Dexie from "dexie";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOutbox } from "./outbox-context";
import { OutboxProvider } from "./outbox-provider";
import { OutboxList } from "./components/outbox-list";
import { OutboxStatusChip } from "./components/outbox-status";
import { useOutboxSignOutGuard } from "./components/sign-out-guard";
import { outboxDatabaseName } from "./outbox-db";
import { ProblemReportForm } from "./reports/problem-report-form";
import { setOnline, signIn } from "./test/setup";

const users: string[] = [];
afterEach(async () => {
  for (const user of users.splice(0)) await Dexie.delete(outboxDatabaseName("ten_riverbed", user));
});

function SignOutButton({ onSignedOut }: { onSignedOut: () => void }) {
  const { requestSignOut, dialog } = useOutboxSignOutGuard(onSignedOut);
  return (
    <>
      <button type="button" onClick={requestSignOut}>
        Sign out
      </button>
      {dialog}
    </>
  );
}

function QueueButton() {
  const { outbox } = useOutbox();
  return (
    <button
      type="button"
      disabled={!outbox}
      onClick={() =>
        void outbox?.enqueue(
          "delay-notes",
          { client_id: crypto.randomUUID(), deployment_id: "dep_ex02", reason: "Waiting for trucks", occurred_at: new Date(Date.now() - 60_000).toISOString() },
          "EX 02: Waiting for trucks",
        )
      }
    >
      Queue
    </button>
  );
}

/** The Queue button is disabled until the user's database is open. */
async function queueButton() {
  const button = await screen.findByRole("button", { name: "Queue" });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}

function renderWithOutbox(userId: string, extra: React.ReactNode = null, onSignedOut = vi.fn()) {
  users.push(userId);
  const ui = (id: string) => (
    <OutboxProvider key={id} tenantId="ten_riverbed" userId={id}>
      <OutboxStatusChip />
      <QueueButton />
      <SignOutButton onSignedOut={onSignedOut} />
      {extra}
      <OutboxList />
    </OutboxProvider>
  );
  const router = createMemoryRouter([{ path: "*", element: ui(userId) }]);
  const view = render(<RouterProvider router={router} />);
  return {
    ...view,
    switchUser: (next: string) => {
      users.push(next);
      const r = createMemoryRouter([{ path: "*", element: ui(next) }]);
      view.rerender(<RouterProvider router={r} />);
    },
  };
}

describe("outbox UI", () => {
  it("shows 'Waiting to send (n)' while offline and lists the item", async () => {
    setOnline(false);
    const user = userEvent.setup();
    renderWithOutbox("usr_chip");
    await user.click(await queueButton());
    expect(await screen.findByRole("link", { name: "Outbox: Waiting to send (1)" })).toHaveAttribute("href", "/outbox");
    const list = screen.getByRole("list");
    expect(within(list).getByText("EX 02: Waiting for trucks")).toBeInTheDocument();
    expect(within(list).getByText("Waiting to send")).toBeInTheDocument();
  });

  it("shows a rejected item with its error and 'Needs attention'", async () => {
    await signIn("employee");
    const user = userEvent.setup();
    renderWithOutbox("usr_tinashe_ui");
    await user.click(await queueButton());
    expect(await screen.findByText("Rejected – needs attention")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/Not accepted: .*Not one of your deployments/);
    expect(screen.getByRole("link", { name: "Outbox: Needs attention (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Remove from this phone/ })).toBeInTheDocument();
  });

  it("warns before signing out with unsent items; signs out straight away without", async () => {
    setOnline(false);
    const user = userEvent.setup();
    const onSignedOut = vi.fn();
    renderWithOutbox("usr_guard", null, onSignedOut);
    await screen.findByRole("button", { name: "Queue" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Queue" })).toBeEnabled());

    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(onSignedOut).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Queue" }));
    await screen.findByRole("link", { name: "Outbox: Waiting to send (1)" });
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    const dialog = await screen.findByRole("dialog", { name: "1 report is not sent yet" });
    expect(dialog).toHaveTextContent("stay on this phone in your account only");
    await user.click(within(dialog).getByRole("button", { name: "Stay signed in" }));
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await user.click(await screen.findByRole("button", { name: "Sign out anyway" }));
    expect(onSignedOut).toHaveBeenCalledTimes(2);
  });

  it("never shows one user's items to the next user on the same device", async () => {
    setOnline(false);
    const user = userEvent.setup();
    const view = renderWithOutbox("usr_first");
    await waitFor(() => expect(screen.getByRole("button", { name: "Queue" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Queue" }));
    await screen.findByRole("link", { name: "Outbox: Waiting to send (1)" });

    act(() => view.switchUser("usr_second"));
    expect(await screen.findByRole("link", { name: "Outbox: nothing waiting to send" })).toBeInTheDocument();
    expect(await screen.findByText("Nothing saved on this phone.")).toBeInTheDocument();
    expect(screen.queryByText("EX 02: Waiting for trucks")).not.toBeInTheDocument();
  });
});

describe("ProblemReportForm", () => {
  it("validates, saves offline, then shows Sent ✓ once back online", async () => {
    await signIn("employee");
    setOnline(false);
    const user = userEvent.setup();
    renderWithOutbox("usr_tinashe", <ProblemReportForm />);
    const save = await screen.findByRole("button", { name: "Save and send report" });
    await waitFor(() => expect(save).toBeEnabled());

    await user.click(save);
    expect(await screen.findByText("Describe the problem in a few words")).toBeInTheDocument();

    await user.type(screen.getByLabelText("What is the problem?"), "Track tension low on EX 01");
    await user.click(screen.getByRole("button", { name: "Save and send report" }));
    const status = await screen.findByText("Report saved on this phone.");
    const box = status.closest("div") as HTMLElement;
    expect(within(box).getByText("Waiting to send")).toBeInTheDocument();
    expect(screen.getByLabelText("What is the problem?")).toHaveValue("");

    act(() => setOnline(true));
    expect(await within(box).findByText("Sent ✓", {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it("adds the location with its accuracy when asked", async () => {
    const getCurrentPosition = vi.fn((ok: PositionCallback) =>
      ok({ coords: { latitude: -17.1, longitude: 31.05, accuracy: 12.4 } } as GeolocationPosition),
    );
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
    const user = userEvent.setup();
    renderWithOutbox("usr_location", <ProblemReportForm />);
    await user.click(await screen.findByLabelText("Add my location"));
    expect(await screen.findByText("Location added (accuracy ±12 m)")).toBeInTheDocument();
  });
});
