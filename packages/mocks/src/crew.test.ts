import {
  ChecklistRow,
  CrewAssignment,
  CrewList,
  CrewTask,
  DashboardSummary,
  END_OF_SHIFT_ITEMS,
  MyDay,
  Paginated,
  ProblemDetails,
  Shift,
  ShiftCloseCheck,
  ShiftClosure,
} from "@mine360/schemas";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { SEED_IDS, shiftIdFor } from "./seed";
import { at, useMockApi, type CallResult } from "./test/harness";

/** Phase 2 of addons.md, the same cases as backend/tests/test_crew.py. */
const { call, login } = useMockApi();
const shift = shiftIdFor("2026-11-26");
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);

/** Gives a seeded person without a login a password (as the PM), then signs them in. */
async function signInAs(userId: string): Promise<string> {
  const pm = await login("manager");
  const email = `${userId}@riverbed.example`;
  const patched = await call("PATCH", `/users/${userId}`, { token: pm, body: { email, password: "start-here-1" } });
  expect(patched.status).toBe(200);
  const result = await call<{ access_token: string }>("POST", "/auth/login", { body: { phone_or_email: email, password: "start-here-1" } });
  expect(result.status).toBe(200);
  return result.body.access_token;
}

async function closableNorth(token: string) {
  await call("POST", "/deployments/dep_fl01/cancel", { token, body: { reason: "Loader not needed" } });
  for (const id of ["usr_rumbi", "usr_munya", "usr_precious", "usr_takudzwa", "usr_kuda", "usr_tafadzwa"]) {
    await call("PUT", `/shifts/${shift}/attendance/${id}`, { token, body: { status: "present" } });
  }
}

describe("shift hours (#40, CQ-55)", () => {
  it("records the section's actual start once, by a Site manager (ADD-37)", async () => {
    const token = await login("farai");
    const employee = await login("employee");
    const started = await call("POST", `/shifts/${shift}/start`, { token, body: { section_id: SEED_IDS.sectionNorth, started_at: at("06:30") } });
    const again = await call("POST", `/shifts/${shift}/start`, { token, body: { section_id: SEED_IDS.sectionNorth, started_at: at("06:31") } });
    const other = await call("POST", `/shifts/${shift}/start`, { token: employee, body: { section_id: SEED_IDS.sectionSouth, started_at: at("06:30") } });
    const future = await call("POST", `/shifts/${shift}/start`, { token, body: { section_id: SEED_IDS.sectionNorth, started_at: at("23:00") } });

    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(Shift.parse(started.body).section_hours).toEqual([
      { section_id: SEED_IDS.sectionNorth, started_at: at("06:30"), started_by_name: "Farai Ncube", ended_at: null, ended_by_name: null },
    ]);
    expect(again.status).toBe(409);
    expect(problemOf(other).code).toBe("FORBIDDEN");
    expect(problemOf(future).errors).toEqual([{ field: "started_at", message: "Cannot be in the future" }]);
  });

  it("lets the supervisor choose the planned start and finish", async () => {
    const token = await login("farai");
    const body = { date: "2026-11-27", kind: "day", section_ids: [SEED_IDS.sectionNorth] };
    const planned = await call("POST", "/shifts", { token, body: { ...body, starts_at: "2026-11-27T03:30:00.000Z", ends_at: "2026-11-27T15:00:00.000Z" } });
    const backwards = await call("POST", "/shifts", {
      token,
      body: { ...body, kind: "night", starts_at: "2026-11-27T16:00:00.000Z", ends_at: "2026-11-27T15:00:00.000Z" },
    });

    expect(planned.status).toBe(201);
    expect(Shift.parse(planned.body)).toMatchObject({ starts_at: "2026-11-27T03:30:00.000Z", ends_at: "2026-11-27T15:00:00.000Z" });
    expect(problemOf(backwards).errors).toEqual([{ field: "ends_at", message: "Finish must be after the start" }]);
  });
});

describe("handover (ADD-20, CQ-55)", () => {
  it("records the end, and only the named person accepts the handover, once", async () => {
    const farai = await login("farai");
    const pm = await login("manager");
    await closableNorth(farai);
    await call("POST", `/shifts/${shift}/start`, { token: farai, body: { section_id: SEED_IDS.sectionNorth, started_at: at("06:10") } });
    const close = { section_id: SEED_IDS.sectionNorth, handover_note: "EX 01 parked", handover_to_id: "usr_blessing" };

    const tooEarly = await call("POST", `/shifts/${shift}/close`, { token: farai, body: { ...close, ended_at: at("06:00") } });
    const closed = await call("POST", `/shifts/${shift}/close`, { token: farai, body: { ...close, ended_at: at("18:55") } });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    const pending = Paginated(ShiftClosure).parse((await call("GET", "/shift-closures?pending=true", { token: pm })).body);
    const byPm = await call("POST", `/shifts/${shift}/handover/accept`, { token: pm, body: { section_id: SEED_IDS.sectionNorth } });
    const blessing = await signInAs("usr_blessing");
    const forBlessing = Paginated(ShiftClosure).parse((await call("GET", "/shift-closures?for_me=true", { token: blessing })).body);
    const accepted = await call("POST", `/shifts/${shift}/handover/accept`, { token: blessing, body: { section_id: SEED_IDS.sectionNorth } });
    const twice = await call("POST", `/shifts/${shift}/handover/accept`, { token: blessing, body: { section_id: SEED_IDS.sectionNorth } });

    expect(problemOf(tooEarly).errors).toEqual([{ field: "ended_at", message: "Not before the 06:10 start" }]);
    expect(ShiftCloseCheck.parse(closed.body)).toMatchObject({ started_at: at("06:10"), ended_at: at("18:55"), handover_to_name: "Blessing Zulu" });
    expect(pending.items.map((c) => [c.section_id, c.handover_accepted_at])).toEqual([[SEED_IDS.sectionNorth, null]]);
    expect(forBlessing.items[0]?.for_me).toBe(true);
    expect(byPm.status).toBe(403);
    expect(ShiftCloseCheck.parse(accepted.body).handover_accepted_by_name).toBe("Blessing Zulu");
    expect(twice.status).toBe(409);
  });
});

describe("crew list (#24, CQ-56)", () => {
  it("gives everyone a machine or a job; operators come from the release", async () => {
    const token = await login("farai");
    const url = `/shifts/${shift}/crew`;
    const crew = CrewList.parse((await call("GET", `${url}?section_id=${SEED_IDS.sectionNorth}`, { token })).body);
    const rows = Object.fromEntries(crew.items.map((r) => [r.employee.id, r]));
    const taken = await call("PUT", `${url}/usr_rumbi`, { token, body: { section_id: SEED_IDS.sectionNorth, equipment_id: SEED_IDS.tt01 } });
    const operator = await call("PUT", `${url}/usr_tafadzwa`, { token, body: { section_id: SEED_IDS.sectionNorth, task: "Sweep" } });
    const nothing = await call("PUT", `${url}/usr_rumbi`, { token, body: { section_id: SEED_IDS.sectionNorth } });
    const given = await call("PUT", `${url}/usr_rumbi`, { token, body: { section_id: SEED_IDS.sectionNorth, equipment_id: SEED_IDS.tt02, task: "Haul" } });

    expect(crew.confirmed_by_name).toBe("Farai Ncube");
    expect(rows.usr_tinashe?.assignment).toMatchObject({ source: "release", equipment: { code: "EX 01" } });
    expect(rows.usr_kuda?.assignment).toMatchObject({ source: "crew_list", equipment: { code: "TT 01" } });
    expect(problemOf(taken).errors).toEqual([{ field: "equipment_id", message: "TT 01 is already given to Kudakwashe Marufu" }]);
    expect(operator.status).toBe(409);
    expect(problemOf(nothing).errors).toEqual([{ field: "task", message: "Give a machine or a job" }]);
    // Changing the list asks the supervisor to confirm it again.
    expect(CrewList.parse(given.body).confirmed_at).toBeNull();
  });

  it("lets the worker tick their assignment and their tasks (#41, CQ-57)", async () => {
    const farai = await login("farai");
    const tinashe = await login("employee");
    const takudzwa = await signInAs("usr_takudzwa");

    const mine = CrewAssignment.parse((await call("POST", `/shifts/${shift}/crew/me/confirm`, { token: takudzwa })).body);
    const task = CrewTask.parse(
      (await call("POST", `/shifts/${shift}/tasks`, { token: farai, body: { section_id: SEED_IDS.sectionNorth, employee_id: "usr_takudzwa", title: "Fill the potholes" } })).body,
    );
    const notYours = await call("POST", `/tasks/${task.id}/done`, { token: tinashe });
    const done = CrewTask.parse((await call("POST", `/tasks/${task.id}/done`, { token: takudzwa })).body);
    const crewTask = CrewTask.parse((await call("POST", "/tasks/tsk_north_ramp/done", { token: tinashe })).body);
    const day = MyDay.parse((await call("GET", "/me/today", { token: takudzwa })).body);
    const employeeCannot = await call("POST", `/shifts/${shift}/tasks`, { token: tinashe, body: { section_id: SEED_IDS.sectionNorth, title: "x" } });

    expect(mine).toMatchObject({ task: "Clear the haul road" });
    expect(mine.confirmed_at).not.toBeNull();
    expect(notYours.status).toBe(403);
    expect([done.done_by_name, crewTask.done_by_name]).toEqual(["Takudzwa Banda", "Tinashe Dube"]);
    expect(day.crew_assignment?.task).toBe("Clear the haul road");
    expect(Object.fromEntries(day.tasks.filter((t) => t.key.startsWith("task_")).map((t) => [t.label, t.done]))).toEqual({
      "Clear spillage at the wash-plant ramp": true,
      "Fill the potholes": true,
    });
    expect(employeeCannot.status).toBe(403);
  });
});

describe("checklists (ADD-18, CQ-58)", () => {
  it("shows every crew member and every No", async () => {
    const farai = await login("farai");
    const tinashe = await login("employee");
    await call("POST", "/checklists", {
      token: tinashe,
      body: {
        kind: "end_of_shift", shift_id: shift, handover_to_name: "Night guard",
        items: END_OF_SHIFT_ITEMS.map((i) => ({ key: i.key, ok: i.key !== "defects_reported" })),
      },
    });
    const rows = z.array(ChecklistRow).parse((await call("GET", `/shifts/${shift}/checklists?section_id=${SEED_IDS.sectionNorth}`, { token: farai })).body);
    const byName = Object.fromEntries(rows.map((r) => [r.employee.name, r]));

    expect(byName["Tinashe Dube"]?.start_of_shift).not.toBeNull();
    expect(byName["Tinashe Dube"]?.concerns).toEqual(["End: Defects reported — No"]);
    expect(byName["Rumbidzai Nyathi"]?.start_of_shift).toBeNull();
  });
});

describe("unconfirmed driver (ADD-19)", () => {
  it("flags nothing while every moving machine has a confirmed driver", async () => {
    const pm = await login("manager");
    const d = DashboardSummary.parse((await call("GET", "/dashboard", { token: pm })).body);
    expect(d.attention.filter((a) => a.kind === "unconfirmed_driver")).toEqual([]);
  });
});

describe("machines (ADD-23, CQ-52)", () => {
  it("lets a Site manager register machines in any section; employees cannot (ADD-23, ADD-37)", async () => {
    const farai = await login("farai");
    const tinashe = await login("employee");
    const machine = { code: "tt 04", category: "tipper", tank_capacity_l: 400, designed_capacity_t: 20 };
    const created = await call<{ code: string; section_id: string }>("POST", "/equipment", { token: farai, body: { ...machine, section_id: SEED_IDS.sectionNorth } });
    const duplicate = await call("POST", "/equipment", { token: farai, body: { ...machine, code: "TT 04", section_id: SEED_IDS.sectionNorth } });
    const south = await call("POST", "/equipment", { token: farai, body: { ...machine, code: "TT 05", section_id: SEED_IDS.sectionSouth } });
    const employee = await call("POST", "/equipment", { token: tinashe, body: { ...machine, code: "TT 06" } });

    expect(created.status).toBe(201);
    expect([created.body.code, created.body.section_id]).toEqual(["TT 04", SEED_IDS.sectionNorth]);
    expect(problemOf(duplicate).errors).toEqual([{ field: "code", message: "TT 04 is already in the register" }]);
    expect(south.status).toBe(201);
    expect(employee.status).toBe(403);
  });
});

describe("corrections (ADD-09, CQ-51)", () => {
  it("names the record and tells the requester it is theirs", async () => {
    const farai = await login("farai");
    const pm = await login("manager");
    const mine = (await call<{ items: { target_label: string; requested_by_me: boolean }[] }>("GET", "/corrections?decision=pending", { token: farai })).body.items;
    const theirs = (await call<{ items: { requested_by_me: boolean }[] }>("GET", "/corrections?decision=pending", { token: pm })).body.items;
    const created = await call<{ target_label: string }>("POST", "/corrections", {
      token: farai,
      body: { target_type: "deployment", target_id: SEED_IDS.exampleDeployment, field: "planned_idle_h", new_value: 1.5, reason: "Long lunch" },
    });

    expect([mine[0]?.target_label, mine[0]?.requested_by_me]).toEqual(["EX 01 · Work started", true]);
    expect(theirs[0]?.requested_by_me).toBe(false);
    expect(created.body.target_label).toBe("EX 01 deployment");
  });
});
