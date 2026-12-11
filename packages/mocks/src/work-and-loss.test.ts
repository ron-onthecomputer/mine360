import { CrewTask, Deployment, DeploymentEvent, OperatorPeriod, Paginated, ProblemDetails, ProblemReport } from "@mine360/schemas";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { SEED_IDS, shiftIdFor } from "./seed";
import { at, useMockApi, type CallResult } from "./test/harness";

/** additions.md Phase 5 (CQ-75): the same cases as backend/tests/test_work_and_loss.py. Seed day 26 Nov, now 19:00. */
const { call, login } = useMockApi();
const shift = shiftIdFor("2026-11-26");
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const NORTH = SEED_IDS.sectionNorth;

describe("timed assignments (ADD-75)", () => {
  it("gives a worker a timed task with place and machine; untimed tasks keep working", async () => {
    const manager = await login("manager");
    const all = z.array(CrewTask).parse((await call("GET", `/shifts/${shift}/tasks`, { token: manager })).body);
    const grease = all.find((t) => t.id === "tsk_tinashe_grease");
    const ramp = all.find((t) => t.id === "tsk_north_ramp");
    // At 19:00 the 12:00–12:30 task that nobody ticked is overdue.
    expect(grease).toMatchObject({ location: "North pit (block B)", equipment: { code: "EX 01" }, timing: "overdue" });
    expect(ramp).toMatchObject({ starts_at: null, timing: "untimed" });

    const created = await call("POST", `/shifts/${shift}/tasks`, {
      token: manager,
      body: { section_id: NORTH, employee_id: "usr_takudzwa", title: "Dig the drainage trench", location: "Wash plant", starts_at: at("18:30"), ends_at: at("20:00") },
    });
    expect(CrewTask.parse(created.body)).toMatchObject({ timing: "in_progress", location: "Wash plant" });
  });

  it("refuses one time without the other, a finish before the start and overlapping tasks for one worker", async () => {
    const manager = await login("manager");
    const post = (body: object) => call("POST", `/shifts/${shift}/tasks`, { token: manager, body: { section_id: NORTH, employee_id: SEED_IDS.employee, title: "Check the bucket teeth", ...body } });
    const half = await post({ starts_at: at("12:10") });
    const backwards = await post({ starts_at: at("13:00"), ends_at: at("12:00") });
    const overlap = await post({ starts_at: at("12:15"), ends_at: at("13:00") });
    const after = await post({ starts_at: at("12:30"), ends_at: at("13:00") });
    expect(problemOf(half).errors).toEqual([{ field: "ends_at", message: "Give both the start and the finish, or neither" }]);
    expect(problemOf(backwards).errors).toEqual([{ field: "ends_at", message: "Must be after the start" }]);
    expect(overlap.status).toBe(409);
    expect(problemOf(overlap)).toMatchObject({ code: "BOOKING_CONFLICT", errors: [{ field: "starts_at", message: 'Tinashe Dube has "Grease the EX 01 bucket pins at lunch" at that time' }] });
    expect(after.status).toBe(201);
  });

  it("lets a section-scoped employee list only their own tasks", async () => {
    const employee = await login("employee");
    const mine = z.array(CrewTask).parse((await call("GET", `/shifts/${shift}/tasks`, { token: employee })).body);
    expect(mine.map((t) => t.id).sort()).toEqual(["tsk_north_ramp", "tsk_tinashe_grease"]);
  });
});

describe("operator change (ADD-76)", () => {
  it("keeps the original operator and the handover time; the new operator takes over", async () => {
    const manager = await login("manager");
    const id = SEED_IDS.southDeployment;
    const changed = await call("POST", `/deployments/${id}/operator-change`, { token: manager, body: { operator_id: "usr_takudzwa", occurred_at: at("15:00"), reason: "Tapiwa felt unwell" } });
    const periods = z.array(OperatorPeriod).parse((await call("GET", `/deployments/${id}/operators`, { token: manager })).body);
    const timeline = z.array(DeploymentEvent).parse((await call("GET", `/deployments/${id}/timeline`, { token: manager })).body);

    expect(Deployment.parse(changed.body).operator).toEqual({ id: "usr_takudzwa", name: "Takudzwa Banda" });
    expect(periods).toHaveLength(2);
    expect(periods[0]).toMatchObject({ operator: { name: "Tapiwa Mlambo" }, to: at("15:00"), changed_by_name: null });
    expect(periods[1]).toMatchObject({ operator: { name: "Takudzwa Banda" }, from: at("15:00"), to: null, changed_by_name: "Tatenda Moyo", reason: "Tapiwa felt unwell" });
    // INV-01/02: the change is its own event with who recorded it; nothing earlier is rewritten.
    expect(timeline.find((e) => e.kind === "operator_changed")).toMatchObject({ source: "manual", reported_by_name: "Tatenda Moyo", payload: { from: { name: "Tapiwa Mlambo" } } });
  });

  it("refuses a busy operator, the same operator, a time before the release and a finished deployment", async () => {
    const manager = await login("manager");
    const change = (id: string, body: object) => call("POST", `/deployments/${id}/operator-change`, { token: manager, body: { occurred_at: at("15:00"), reason: "Shift swap", ...body } });
    const busy = await change(SEED_IDS.southDeployment, { operator_id: "usr_tafadzwa" });
    const same = await change(SEED_IDS.southDeployment, { operator_id: "usr_tapiwa" });
    const early = await change(SEED_IDS.southDeployment, { operator_id: "usr_takudzwa", occurred_at: at("01:00") });
    const returned = await change(SEED_IDS.exampleDeployment, { operator_id: "usr_takudzwa" });
    const byEmployee = await call("POST", `/deployments/${SEED_IDS.southDeployment}/operator-change`, { token: await login("employee"), body: { operator_id: "usr_takudzwa", occurred_at: at("15:00"), reason: "x" } });

    expect(problemOf(busy)).toMatchObject({ code: "BOOKING_CONFLICT", errors: [{ field: "operator_id" }] });
    expect(problemOf(same).errors?.[0]?.field).toBe("operator_id");
    expect(problemOf(early).code).toBe("SEQUENCE_VIOLATION");
    expect(problemOf(returned).code).toBe("SEQUENCE_VIOLATION");
    expect(byEmployee.status).toBe(403);
  });
});

describe("loss tracking (ADD-77)", () => {
  it("records the cause, owner and fix; the duration comes once it is resolved", async () => {
    const manager = await login("manager");
    const loss = await call("POST", "/problem-reports/prb_tt02_tyre/loss", {
      token: manager,
      body: { cause: "Valve stem sheared", affected: "TT 02", owner_id: "usr_farai", corrective_action: "Replace the valve stem", expected_resolution_at: at("11:00") },
    });
    const before = await call("POST", "/problem-reports/prb_tt02_tyre/loss", {
      token: manager,
      body: { cause: "x x", affected: "TT 02", owner_id: "usr_farai", corrective_action: "x x x", expected_resolution_at: at("05:00") },
    });
    const nobody = await call("POST", "/problem-reports/prb_tt02_tyre/loss", {
      token: manager,
      body: { cause: "x x", affected: "TT 02", owner_id: "nobody", corrective_action: "x x x", expected_resolution_at: at("11:00") },
    });
    const boss = await call("POST", "/problem-reports/prb_tt02_tyre/loss", {
      token: await login("boss"),
      body: { cause: "x x", affected: "TT 02", owner_id: "usr_farai", corrective_action: "x x x", expected_resolution_at: at("11:00") },
    });
    await call("POST", "/problem-reports/prb_tt02_tyre/resolve", { token: manager, body: { note: "Tyre changed" } });
    const list = Paginated(ProblemReport).parse((await call("GET", "/problem-reports", { token: manager })).body);
    const tyre = list.items.find((p) => p.id === "prb_tt02_tyre");

    expect(ProblemReport.parse(loss.body).loss).toMatchObject({ cause: "Valve stem sheared", owner: { name: "Farai Ncube" }, recorded_by_name: "Tatenda Moyo" });
    expect(problemOf(before).errors?.[0]?.field).toBe("expected_resolution_at");
    expect(problemOf(nobody).errors?.[0]?.field).toBe("owner_id");
    expect(boss.status).toBe(403);
    // 06:45 → 19:00 is 735 minutes.
    expect(tyre).toMatchObject({ status: "resolved", duration_min: 735, loss: { cause: "Valve stem sheared" } });
  });
});
