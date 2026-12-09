import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { afterEach, describe, expect, it } from "vitest";
import { mockApi, server } from "../../test/setup";
import { MOCK_API, renderApp, revoke, setOnline, signIn } from "../../test/utils";

const ATTENDANCE_PUT = `${MOCK_API}/shifts/:shiftId/attendance/:employeeId`;
const CLOCK_POST = `${MOCK_API}/clock-events`;

async function openAttendance(alias = "farai") {
  renderApp("/shift/attendance");
  const user = await signIn(alias);
  await screen.findByRole("heading", { level: 1, name: "Attendance" });
  await screen.findByRole("table", { name: "Crew attendance for this shift" });
  return user;
}

/** The table row of one crew member. */
const rowOf = async (name: string) => (await screen.findByRole("cell", { name })).closest("tr") as HTMLElement;
const cellsOf = (row: HTMLElement) => within(row).getAllByRole("cell");

const storedMark = (employeeId: string) => mockApi.runtime.db().attendance.find((a) => a.employee_id === employeeId);
const clockEventsOf = (employeeId: string) => mockApi.runtime.db().clockEvents.filter((c) => c.employee_id === employeeId);

afterEach(() => {
  server.resetHandlers();
  setOnline(true);
});

describe("Attendance table (ADD-41)", () => {
  it("shows each person's role, mark, reason, clock times with their source, and flags mismatches", async () => {
    await openAttendance();
    const headers = within(screen.getByRole("table", { name: "Crew attendance for this shift" })).getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual(
      expect.arrayContaining(["Name", "Role / machine", "Status", "Reason", "Clock in", "Clock out", "Check", "Actions"]),
    );

    const tinashe = await rowOf("Tinashe Dube");
    expect(within(tinashe).getByText(/Excavator operator · EX 01/)).toBeInTheDocument();
    expect(await rowOf("Nomsa Ndlovu")).toBeInTheDocument(); // ADD-37: South pit too

    // INV-02: a manager's clock-in is Manual (by <name>), never shown as the worker's own phone.
    const precious = await rowOf("Precious Mapfumo");
    expect(within(precious).getByText("Late")).toBeInTheDocument();
    expect(within(precious).getByText("Kombi broke down at the Mazowe bridge")).toBeInTheDocument();
    expect(within(precious).getByText("07:35")).toBeInTheDocument();
    expect(within(precious).getByText("Manual · by Farai Ncube")).toBeInTheDocument();

    const takudzwa = await rowOf("Takudzwa Banda");
    expect(within(takudzwa).getByText("Present")).toBeInTheDocument();
    expect(within(takudzwa).getByText("Not clocked in")).toBeInTheDocument();
    expect(within(takudzwa).getByText("Marked present but no clock-in recorded")).toBeInTheDocument();

    const rumbi = await rowOf("Rumbidzai Nyathi");
    expect(within(rumbi).getByText("Not marked")).toBeInTheDocument();
    expect(cellsOf(rumbi)[0]).toHaveTextContent("Rumbidzai Nyathi"); // not marked comes first
    expect(screen.getByRole("button", { name: "Mark all present (1)" })).toBeInTheDocument();
  });

  it("clocks a worker in as Manual (by the manager) without an optimistic update (ADD-40, INV-23)", async () => {
    const user = await openAttendance();
    const rumbi = await rowOf("Rumbidzai Nyathi");
    await user.click(within(rumbi).getByRole("button", { name: "Clock in Rumbidzai Nyathi" }));
    const dialog = await screen.findByRole("dialog", { name: "Clock in: Rumbidzai Nyathi" });
    expect((within(dialog).getByLabelText("Clocked in at") as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/); // now
    await user.click(within(dialog).getByRole("button", { name: "Clock in" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(clockEventsOf("usr_rumbi")).toEqual([
      expect.objectContaining({ kind: "in", method: "supervisor", recorded_by_name: "Farai Ncube", lat: null, inside_site: null }),
    ]);
    const updated = await rowOf("Rumbidzai Nyathi");
    expect(await within(updated).findByText("Manual · by Farai Ncube")).toBeInTheDocument();
    expect(within(updated).getByRole("button", { name: "Clock out Rumbidzai Nyathi" })).toBeInTheDocument();
  });

  it("refuses a clock-out before the clock-in on the time field, and maps the server's order error there too (INV-07)", async () => {
    const user = await openAttendance();
    await user.click(within(await rowOf("Tafadzwa Chirwa")).getByRole("button", { name: "Clock out Tafadzwa Chirwa" }));
    const dialog = await screen.findByRole("dialog", { name: "Clock out: Tafadzwa Chirwa" });
    const time = within(dialog).getByLabelText("Clocked out at");
    const today = (time as HTMLInputElement).value.slice(0, 10);
    await user.clear(time);
    await user.type(time, `${today}T06:30`);
    await user.click(within(dialog).getByRole("button", { name: "Clock out" }));
    expect(await within(dialog).findByText("Cannot be before the clock-in (06:45)")).toBeInTheDocument();
    expect(clockEventsOf("usr_tafadzwa")).toHaveLength(1);

    server.use(
      http.post(
        CLOCK_POST,
        () =>
          HttpResponse.json(
            { type: "about:blank", title: "Out of order", status: 409, code: "SEQUENCE_VIOLATION", detail: "Cannot be before the clock-in at 06:45.", errors: [{ field: "occurred_at", message: "Cannot be before the clock-in at 06:45." }] },
            { status: 409 },
          ),
        { once: true },
      ),
    );
    await user.clear(time);
    await user.type(time, `${today}T06:50`);
    await user.click(within(dialog).getByRole("button", { name: "Clock out" }));
    expect(await within(dialog).findByText("Cannot be before the clock-in at 06:45.", { selector: "[data-slot=field-error]" })).toBeInTheDocument();
  });

  it("shows Not saved after a network failure, and Retry reuses the same Idempotency-Key (INV-09, INV-23)", async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(
        CLOCK_POST,
        ({ request }) => {
          keys.push(request.headers.get("Idempotency-Key"));
          return HttpResponse.error();
        },
        { once: true },
      ),
    );
    const user = await openAttendance();
    await user.click(within(await rowOf("Rumbidzai Nyathi")).getByRole("button", { name: "Clock in Rumbidzai Nyathi" }));
    const dialog = await screen.findByRole("dialog", { name: "Clock in: Rumbidzai Nyathi" });
    await user.click(within(dialog).getByRole("button", { name: "Clock in" }));
    expect(await within(dialog).findByText("Not saved")).toBeInTheDocument();
    expect(clockEventsOf("usr_rumbi")).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(clockEventsOf("usr_rumbi")).toHaveLength(1));
    expect(keys).toHaveLength(1);
    expect(mockApi.runtime.idempotency.has(`usr_farai ${keys[0]}`)).toBe(true);
  });

  it("Mark all present clocks in everyone not marked yet, in one request", async () => {
    const user = await openAttendance();
    await user.click(screen.getByRole("button", { name: "Mark all present (1)" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark all present" });
    expect(within(within(dialog).getByRole("list", { name: "People to clock in" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Rumbidzai Nyathi",
    ]);
    await user.click(within(dialog).getByRole("button", { name: "Clock in 1 person" }));
    await waitFor(() => expect(clockEventsOf("usr_rumbi")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Mark all present/ })).not.toBeInTheDocument());
  });

  it("marks absent with a required reason from the Mark dialog", async () => {
    const user = await openAttendance();
    await user.click(within(await rowOf("Rumbidzai Nyathi")).getByRole("button", { name: "Mark Rumbidzai Nyathi" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark Rumbidzai Nyathi" });
    await user.click(within(dialog).getByRole("radio", { name: "Absent" }));
    await user.click(within(dialog).getByRole("button", { name: "Save mark" }));
    expect(await within(dialog).findByText("Give a reason for absent, late or leave")).toBeInTheDocument();
    expect(storedMark("usr_rumbi")).toBeUndefined();

    await user.type(within(dialog).getByLabelText("Reason (required)"), "Funeral in Bindura");
    await user.click(within(dialog).getByRole("button", { name: "Save mark" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const rumbi = await rowOf("Rumbidzai Nyathi");
    expect(await within(rumbi).findByText("Funeral in Bindura")).toBeInTheDocument();
    expect(storedMark("usr_rumbi")).toMatchObject({ status: "absent", reason: "Funeral in Bindura", marked_by_name: "Farai Ncube" });
  });

  it("explains a FORBIDDEN answer clearly (INV-20)", async () => {
    server.use(
      http.put(
        ATTENDANCE_PUT,
        () => HttpResponse.json({ type: "about:blank", title: "Refused", status: 403, code: "FORBIDDEN", detail: "Your role does not allow this action." }, { status: 403 }),
        { once: true },
      ),
    );
    const user = await openAttendance();
    await user.click(within(await rowOf("Rumbidzai Nyathi")).getByRole("button", { name: "Mark Rumbidzai Nyathi" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark Rumbidzai Nyathi" });
    await user.click(within(dialog).getByRole("button", { name: "Save mark" }));
    expect(await within(dialog).findByText(/Your role cannot do this\. Your role does not allow this action/)).toBeInTheDocument();
    expect(storedMark("usr_rumbi")).toBeUndefined();
  });

  it("disables clocking and marking while offline with Needs connection (INV-23)", async () => {
    await openAttendance();
    const rumbi = await rowOf("Rumbidzai Nyathi");
    setOnline(false);
    const buttons = await within(rumbi).findAllByRole("button", { name: "Needs connection" });
    expect(buttons).toHaveLength(2);
    for (const b of buttons) expect(b).toBeDisabled();
  });

  it("shows a role without attendance.mark the table without clock or mark actions (INV-20)", async () => {
    revoke("site_manager", "attendance.mark");
    await openAttendance("manager");
    expect(await rowOf("Rumbidzai Nyathi")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Actions" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Clock in |Mark all present)/ })).not.toBeInTheDocument();
  });
});
