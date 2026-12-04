import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { afterEach, describe, expect, it } from "vitest";
import { mockApi, server } from "../../test/setup";
import { MOCK_API, renderApp, setOnline, signIn } from "../../test/utils";

const ATTENDANCE_PUT = `${MOCK_API}/shifts/:shiftId/attendance/:employeeId`;

async function openAttendance() {
  renderApp("/attendance");
  const user = await signIn("supervisor");
  await screen.findByRole("heading", { level: 1, name: "Attendance" });
  return user;
}

const personCard = async (name: string) =>
  (await screen.findByRole("heading", { level: 3, name })).closest("[data-slot=card]") as HTMLElement;

function storedMark(employeeId: string) {
  return mockApi.runtime.db().attendance.find((a) => a.employee_id === employeeId);
}

afterEach(() => {
  server.resetHandlers();
  setOnline(true);
});

describe("Attendance", () => {
  it("lists my crew with the supervisor mark beside the self clock-in, and flags mismatches", async () => {
    await openAttendance();
    expect(await screen.findByRole("heading", { level: 3, name: "Tinashe Dube" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3, name: "Nomsa Ndlovu" })).not.toBeInTheDocument(); // South pit

    const takudzwa = await personCard("Takudzwa Banda");
    expect(within(takudzwa).getByText("Present")).toBeInTheDocument();
    expect(within(takudzwa).getByText("No clock-in")).toBeInTheDocument();
    expect(within(takudzwa).getByText("Marked present but no clock-in recorded")).toBeInTheDocument();

    const precious = await personCard("Precious Mapfumo");
    expect(within(precious).getByText("Late")).toBeInTheDocument();
    expect(within(precious).getByText(/Kombi broke down/)).toBeInTheDocument();
    expect(within(precious).getByText("07:35")).toBeInTheDocument(); // her own clock-in

    const rumbi = await personCard("Rumbidzai Nyathi");
    expect(within(rumbi).getAllByText("Not marked").length).toBeGreaterThan(0);
    expect(within(rumbi).getByText("Inside the site · ±14 m")).toBeInTheDocument();
  });

  it("requires a reason unless present, then saves without an optimistic update", async () => {
    const user = await openAttendance();
    const rumbi = await personCard("Rumbidzai Nyathi");
    await user.click(within(rumbi).getByRole("radio", { name: "Absent" }));
    await user.click(within(rumbi).getByRole("button", { name: "Save mark" }));
    expect(await within(rumbi).findByText("Give a reason for absent, late or leave")).toBeInTheDocument();
    expect(storedMark("usr_rumbi")).toBeUndefined();

    await user.type(within(rumbi).getByLabelText("Reason (required)"), "Funeral in Bindura");
    await user.click(within(rumbi).getByRole("button", { name: "Save mark" }));
    // The editor closes only after the server accepted the mark and the list was refetched.
    expect(await within(rumbi).findByRole("button", { name: "Change mark" })).toBeInTheDocument();
    expect(within(rumbi).getByText("Absent")).toBeInTheDocument();
    expect(within(rumbi).getByText("Reason: Funeral in Bindura")).toBeInTheDocument();
    expect(within(rumbi).getByText(/By Farai Ncube at/)).toBeInTheDocument();
    expect(storedMark("usr_rumbi")).toMatchObject({ status: "absent", reason: "Funeral in Bindura", marked_by_name: "Farai Ncube" });
  });

  it("shows Not saved after a network failure, and Retry reuses the same Idempotency-Key (INV-09, INV-23)", async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.put(
        ATTENDANCE_PUT,
        ({ request }) => {
          keys.push(request.headers.get("Idempotency-Key"));
          return HttpResponse.error();
        },
        { once: true },
      ),
    );
    const user = await openAttendance();
    const rumbi = await personCard("Rumbidzai Nyathi");
    await user.click(within(rumbi).getByRole("button", { name: "Save mark" })); // present
    expect(await within(rumbi).findByText("Not saved")).toBeInTheDocument();
    expect(within(rumbi).getByText(/No connection/)).toBeInTheDocument();
    expect(storedMark("usr_rumbi")).toBeUndefined();

    await user.click(within(rumbi).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(storedMark("usr_rumbi")?.status).toBe("present"));
    expect(keys).toHaveLength(1);
    expect(mockApi.runtime.idempotency.has(`usr_farai ${keys[0]}`)).toBe(true);
  });

  it("explains SECTION_FORBIDDEN and FORBIDDEN answers clearly", async () => {
    const problem = (code: string, detail: string) =>
      HttpResponse.json({ type: "about:blank", title: "Refused", status: 403, code, detail }, { status: 403 });
    server.use(http.put(ATTENDANCE_PUT, () => problem("SECTION_FORBIDDEN", "South pit is not one of your sections (North pit)."), { once: true }));
    const user = await openAttendance();
    const rumbi = await personCard("Rumbidzai Nyathi");
    await user.click(within(rumbi).getByRole("button", { name: "Save mark" }));
    expect(await within(rumbi).findByText(/Outside your sections\. South pit is not one of your sections/)).toBeInTheDocument();

    server.use(http.put(ATTENDANCE_PUT, () => problem("FORBIDDEN", "Your role does not allow this action."), { once: true }));
    await user.click(within(rumbi).getByRole("button", { name: "Save mark" }));
    expect(await within(rumbi).findByText(/Your role cannot do this\. Your role does not allow this action/)).toBeInTheDocument();
    expect(storedMark("usr_rumbi")).toBeUndefined();
  });

  it("disables marking while offline with Needs connection (INV-23)", async () => {
    await openAttendance();
    const rumbi = await personCard("Rumbidzai Nyathi");
    setOnline(false);
    expect(within(rumbi).getByRole("button", { name: "Needs connection" })).toBeDisabled();
    expect(within(await personCard("Tinashe Dube")).getByRole("button", { name: "Needs connection" })).toBeDisabled();
  });
});
