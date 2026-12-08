import { Attendance, ClockEvent, ClockEventBatch, MyDay, Paginated, ProblemDetails } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { shiftIdFor } from "./seed";
import { at, useMockApi, type CallResult } from "./test/harness";

/** Phase 2 of addons-4.md (ADD-40, ADD-41): the same cases as backend/tests/test_clock_in.py. */
const { api, call, login } = useMockApi();
const shift = shiftIdFor("2026-11-26");
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const here = { lat: -17.1002, lon: 31.0503, accuracy_m: 8 };

async function rowOf(token: string, employeeId: string) {
  const list = Paginated(Attendance).parse((await call("GET", `/shifts/${shift}/attendance?limit=200`, { token })).body);
  return list.items.find((a) => a.employee.id === employeeId);
}

describe("manager clock-in (ADD-40)", () => {
  it("clocks a worker in without a location, as Manual by the manager, and marks them late after the grace period", async () => {
    const farai = await login("farai");
    const res = await call("POST", "/clock-events", { token: farai, body: { kind: "in", employee_id: "usr_rumbi", occurred_at: at("06:25") } });

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(ClockEvent.parse(res.body)).toMatchObject({
      employee_id: "usr_rumbi", kind: "in", occurred_at: at("06:25"), method: "supervisor", recorded_by_name: "Farai Ncube",
      lat: null, lon: null, accuracy_m: null, inside_site: null,
    });
    const row = await rowOf(farai, "usr_rumbi");
    expect(row).toMatchObject({ status: "late", reason: "Clocked in 25 min after the 06:00 start", marked_by_name: "Farai Ncube", mismatch: null, job: "Tipper driver" });
    expect(row?.clock_in?.id).toBe(ClockEvent.parse(res.body).id);
  });

  it("marks present within the grace period, and replaces an absent mark (they came after all)", async () => {
    const farai = await login("farai");
    await call("PUT", `/shifts/${shift}/attendance/usr_rumbi`, { token: farai, body: { status: "absent", reason: "Not seen" } });
    await call("POST", "/clock-events", { token: farai, body: { kind: "in", employee_id: "usr_rumbi", occurred_at: at("06:05") } });

    expect(await rowOf(farai, "usr_rumbi")).toMatchObject({ status: "present", reason: null, marked_by_name: "Farai Ncube" });
  });

  it("keeps the order: no second clock-in, no clock-out before the clock-in (INV-07)", async () => {
    const farai = await login("farai");
    const again = await call("POST", "/clock-events", { token: farai, body: { kind: "in", employee_id: "usr_tafadzwa" } });
    const early = await call("POST", "/clock-events", { token: farai, body: { kind: "out", employee_id: "usr_tafadzwa", occurred_at: at("06:30") } });
    const notIn = await call("POST", "/clock-events", { token: farai, body: { kind: "out", employee_id: "usr_rumbi" } });
    const future = await call("POST", "/clock-events", { token: farai, body: { kind: "in", employee_id: "usr_rumbi", occurred_at: at("23:00") } });
    const out = await call("POST", "/clock-events", { token: farai, body: { kind: "out", employee_id: "usr_tafadzwa", occurred_at: at("17:30") } });

    expect(again.status).toBe(409);
    expect(problemOf(again).detail).toBe("Tafadzwa Chirwa clocked in at 06:45 already.");
    expect(problemOf(early).errors).toEqual([{ field: "occurred_at", message: "Cannot be before the clock-in at 06:45." }]);
    expect(problemOf(notIn).detail).toBe("Rumbidzai Nyathi is not clocked in.");
    expect(problemOf(future).errors).toEqual([{ field: "occurred_at", message: "Cannot be in the future" }]);
    expect(out.status).toBe(201);
    expect((await rowOf(farai, "usr_tafadzwa"))?.clock_out?.occurred_at).toBe(at("17:30"));
  });

  it("refuses a worker's own clock-in while the employee_self_clock flag is off, and allows it when on", async () => {
    const tinashe = await login("employee");
    const off = await call("POST", "/clock-events", { token: tinashe, body: { kind: "out", ...here } });
    const someoneElse = await call("POST", "/clock-events", { token: tinashe, body: { kind: "in", employee_id: "usr_rumbi" } });
    const day = MyDay.parse((await call("GET", "/me/today", { token: tinashe })).body);

    expect(off.status).toBe(403);
    expect(problemOf(off).detail).toBe("Your manager clocks you in and out.");
    expect(problemOf(someoneElse).code).toBe("FORBIDDEN");
    expect(day.self_clock).toBe(false);
    expect(day.tasks[0]).toMatchObject({ key: "clock_in", label: "Get clocked in by your manager", done: true });

    const flag = api.runtime.db().featureFlags.find((f) => f.key === "employee_self_clock");
    if (flag) flag.enabled = true;
    const on = await call("POST", "/clock-events", { token: tinashe, body: { kind: "out", ...here } });
    expect(on.status).toBe(201);
    expect(ClockEvent.parse(on.body)).toMatchObject({ method: "app", inside_site: true, recorded_by_name: null });
  });

  it("only a Site manager clocks other people in", async () => {
    const boss = await login("boss");
    const res = await call("POST", "/clock-events", { token: boss, body: { kind: "in", employee_id: "usr_rumbi" } });
    expect(res.status).toBe(403);
  });
});

describe("Mark all present (ADD-41)", () => {
  it("clocks several workers in at once", async () => {
    const farai = await login("farai");
    const res = await call("POST", "/clock-events/batch", { token: farai, body: { kind: "in", employee_ids: ["usr_rumbi", "usr_munya"], occurred_at: at("06:08") } });

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(ClockEventBatch.parse(res.body).items.map((e) => [e.employee_id, e.method])).toEqual([
      ["usr_rumbi", "supervisor"],
      ["usr_munya", "supervisor"],
    ]);
    expect((await rowOf(farai, "usr_rumbi"))?.status).toBe("present");
    expect((await rowOf(farai, "usr_munya"))?.status).toBe("present"); // was absent
  });

  it("is all or nothing: one refused worker records nobody", async () => {
    const farai = await login("farai");
    const before = api.runtime.db().clockEvents.length;
    const res = await call("POST", "/clock-events/batch", { token: farai, body: { kind: "in", employee_ids: ["usr_rumbi", "usr_kuda"], occurred_at: at("06:08") } });

    expect(res.status).toBe(409);
    expect(problemOf(res).detail).toBe("Nobody was clocked in. Kudakwashe Marufu clocked in at 06:42 already.");
    expect(problemOf(res).errors).toEqual([{ field: "employee_ids[1]", message: "Kudakwashe Marufu clocked in at 06:42 already." }]);
    expect(api.runtime.db().clockEvents).toHaveLength(before);
  });
});
