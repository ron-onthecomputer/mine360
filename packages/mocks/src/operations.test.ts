import {
  DashboardSummary,
  FuelRequest,
  Inspection,
  MyDay,
  Paginated,
  ProblemDetails,
  ProblemReport,
  PRESTART_ITEMS,
  ShiftCloseCheck,
  ShiftRequest,
  START_OF_SHIFT_ITEMS,
  END_OF_SHIFT_ITEMS,
  PersonPerformance,
  SiteSettings,
} from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { SEED_IDS, shiftIdFor } from "./seed";
import { at, useMockApi, type CallResult } from "./test/harness";

const { call, login, api } = useMockApi();
const shift = shiftIdFor("2026-11-26");
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);

describe("GET /dashboard (CQ-31, SCP-01…06)", () => {
  it("returns the PM's command dashboard with severity first and estimates kept separate", async () => {
    const token = await login("pm");
    const res = await call("GET", "/dashboard?forecast_hours=3", { token });
    expect(res.status).toBe(200);
    const d = DashboardSummary.parse(res.body);
    // SCP-01: critical items come before warnings.
    const severities = d.attention.map((a) => a.severity);
    expect(severities.indexOf("warning")).toBeGreaterThan(severities.lastIndexOf("critical"));
    // INV-11: expected, camera estimate and measured are separate values.
    expect(d.production.expected_t.kind).toBe("expected");
    expect(d.production.camera_estimate_t.kind).toBe("camera_estimate");
    expect(d.production.measured_t).toMatchObject({ kind: "measured", value: 520 });
    // SCP-04: TT 02 has an open breakdown report → broken, not off.
    expect(d.machines.items.find((m) => m.code === "TT 02")).toMatchObject({ state: "broken" });
    expect(d.machines.counts.broken).toBe(1);
    // SCP-03 / INV-15: EX 02's camera is stale, so no forecast — with the reason.
    expect(d.forecast).toMatchObject({ hours: 3, output_t: { available: false, value: null } });
    expect(d.forecast.output_t.assumptions.join(" ")).toContain("EX 02");
    expect(d.cash).not.toBeNull();
    expect(d.cameras.simulated).toBe(true);
  });

  it("narrows to a supervisor's section and refuses other sections (INV-20)", async () => {
    const token = await login("supervisor");
    const mine = DashboardSummary.parse((await call("GET", `/dashboard?section_id=${SEED_IDS.sectionNorth}`, { token })).body);
    expect(mine.machines.items.map((m) => m.code)).not.toContain("EX 02");
    expect(mine.attendance.expected).toBeGreaterThan(0);
    const other = await call("GET", `/dashboard?section_id=${SEED_IDS.sectionSouth}`, { token });
    expect(other.status).toBe(403);
    expect(problemOf(other).code).toBe("SECTION_FORBIDDEN");
  });
});

describe("fuel requests (CQ-32, SCP-10)", () => {
  it("supervisor requests, PM approves, supervisor confirms receipt with an estimate of how long it lasts", async () => {
    const sup = await login("supervisor");
    const pm = await login("pm");
    const create = await call("POST", "/fuel-requests", {
      token: sup,
      body: { section_id: SEED_IDS.sectionNorth, equipment_id: SEED_IDS.fl01, deployment_id: SEED_IDS.releasedDeployment, litres: 50, reason: "Low after the morning", low_fuel: true },
    });
    expect(create.status).toBe(201);
    const request = FuelRequest.parse(create.body);
    expect(request.state).toBe("requested");

    // Receiving before approval is out of order.
    const early = await call("POST", `/fuel-requests/${request.id}/received`, { token: sup, body: { litres: 50, received_at: at("18:00") } });
    expect(problemOf(early).code).toBe("SEQUENCE_VIOLATION");

    // A supervisor cannot approve fuel (only the PM decides).
    expect((await call("POST", `/fuel-requests/${request.id}/approve`, { token: sup, body: {} })).status).toBe(403);
    const approved = FuelRequest.parse((await call("POST", `/fuel-requests/${request.id}/approve`, { token: pm, body: {} })).body);
    expect(approved).toMatchObject({ state: "approved", decided_by_name: "Tatenda Moyo" });

    const received = FuelRequest.parse(
      (await call("POST", `/fuel-requests/${request.id}/received`, { token: sup, body: { litres: 48, received_at: at("18:30") } })).body,
    );
    expect(received.state).toBe("received");
    expect(received.received?.litres).toBe(48);
    expect(received.received?.lasts_until_at).not.toBeNull();
    expect(received.received?.lasts_assumptions.join(" ")).toContain("Estimate");
  });

  it("never lets a supervisor issue fuel from the ledger (SCP-10)", async () => {
    const sup = await login("supervisor");
    const res = await call("POST", "/fuel/movements", {
      token: sup,
      body: { tank_id: SEED_IDS.mainTank, kind: "issue", litres: 20, equipment_id: SEED_IDS.fl01, occurred_at: at("18:00") },
    });
    expect(res.status).toBe(403);
  });

  it("needs a reason to reject", async () => {
    const pm = await login("pm");
    const res = await call("POST", "/fuel-requests/frq_fl01_topup/reject", { token: pm, body: {} });
    expect(problemOf(res).errors?.[0]?.field).toBe("note");
  });
});

describe("shift requests (CQ-33, SCP-09)", () => {
  it("employee requests for themselves; the supervisor decides; nobody decides their own", async () => {
    const emp = await login("employee");
    const sup = await login("supervisor");
    const create = await call("POST", "/shift-requests", {
      token: emp,
      body: { section_id: SEED_IDS.sectionNorth, kind: "food", for_employee_id: "usr_kuda", note: "Water bottle" },
    });
    const mine = ShiftRequest.parse(create.body);
    // The server ignores for_employee_id from an employee.
    expect(mine.for_employee?.name).toBe("Tinashe Dube");
    expect(mine.mine).toBe(true);

    const own = await call("POST", "/shift-requests/srq_takudzwa_shovel/decision", { token: sup, body: { decision: "approved" } });
    expect(own.status).toBe(403);
    // ADD-11: the supervisor never approves.
    expect((await call("POST", `/shift-requests/${mine.id}/decision`, { token: sup, body: { decision: "approved" } })).status).toBe(403);

    // Employees only ever see their own requests.
    const list = Paginated(ShiftRequest).parse((await call("GET", "/shift-requests", { token: emp })).body);
    expect(list.items.every((r) => r.for_employee?.name === "Tinashe Dube")).toBe(true);
  });
});

describe("request escalation and money (CQ-48, ADD-11)", () => {
  it("keeps the original when adjusted; the PM's approval creates the linked cash request", async () => {
    const emp = await login("employee");
    const sup = await login("supervisor");
    const pm = await login("pm");
    const create = await call("POST", "/shift-requests", {
      token: emp,
      body: { section_id: SEED_IDS.sectionNorth, kind: "other", note: "Torch", estimated_value: { amount: "40.00", currency: "USD" } },
    });
    const id = ShiftRequest.parse(create.body).id;
    expect((await call("POST", `/shift-requests/${id}/decision`, { token: pm, body: { decision: "approved" } })).status).toBe(409);
    const changes = { kind: "tools", note: "Two torches", estimated_value: { amount: "30.00", currency: "USD" } };
    expect(problemOf(await call("POST", `/shift-requests/${id}/escalate`, { token: sup, body: { changes } })).errors?.[0]?.field).toBe("reason");
    const escalated = ShiftRequest.parse((await call("POST", `/shift-requests/${id}/escalate`, { token: sup, body: { changes, reason: "Cheaper model" } })).body);
    expect(escalated).toMatchObject({ state: "escalated", adjusted_by_name: "Farai Ncube", original: { kind: "other", note: "Torch" } });
    const approved = ShiftRequest.parse((await call("POST", `/shift-requests/${id}/decision`, { token: pm, body: { decision: "approved" } })).body);
    const cash = api.runtime.db().cashRequests.find((c) => c.id === approved.cash_request_id);
    expect(cash).toMatchObject({ state: "approved", amount: { amount: "30.00" }, released: { amount: "0.00" } });
  });

  it("says at which stage a request was rejected", async () => {
    const sup = await login("supervisor");
    const res = await call("POST", "/shift-requests/srq_tinashe_gloves/decision", { token: sup, body: { decision: "rejected", note: "Issued on Monday" } });
    expect(ShiftRequest.parse(res.body)).toMatchObject({ state: "rejected", rejected_stage: "supervisor", decision_note: "Issued on Monday" });
  });
});

describe("inspections and problem reports (CQ-34, CQ-36)", () => {
  it("records a pre-start inspection and needs a description for defects", async () => {
    const sup = await login("supervisor");
    const items = PRESTART_ITEMS.map((i) => ({ key: i.key, ok: i.key !== "lights_horn" }));
    const missingNote = await call("POST", "/inspections", {
      token: sup,
      body: { equipment_id: SEED_IDS.fl01, section_id: SEED_IDS.sectionNorth, inspected_at: at("18:00"), items },
    });
    expect(problemOf(missingNote).errors?.[0]?.field).toBe("defects_note");
    const res = await call("POST", "/inspections", {
      token: sup,
      body: { equipment_id: SEED_IDS.fl01, section_id: SEED_IDS.sectionNorth, inspected_at: at("18:00"), items, defects_note: "Reverse alarm silent" },
    });
    expect(Inspection.parse(res.body).result).toBe("defects");
  });

  it("raises a Safety stop as a critical alert on the operator's machine (SCP-13)", async () => {
    const pm = await login("pm");
    // Make EX 01 active again for Tinashe so the machine is inferred.
    const db = api.runtime.db();
    const dep = db.deployments.find((d) => d.id === SEED_IDS.exampleDeployment);
    if (dep) dep.status = "working";
    const emp = await login("employee");
    const res = await call("POST", "/problem-reports", {
      token: emp,
      body: { client_id: "0190f000-0000-7000-8000-0000000000aa", kind: "safety_stop", description: "Bank collapsing near the bucket", occurred_at: at("18:00") },
    });
    expect(res.status).toBe(201);
    expect(db.notifications[0]).toMatchObject({ severity: "critical", kind: "safety_stop" });
    const list = Paginated(ProblemReport).parse((await call("GET", "/problem-reports?status=open", { token: pm })).body);
    expect(list.items.find((p) => p.kind === "safety_stop")).toMatchObject({ equipment_code: "EX 01", reported_by_name: "Tinashe Dube" });
  });
});

describe("employee day (CQ-35, SCP-12)", () => {
  it("returns my assignment, supervisor, tasks and no finances", async () => {
    const emp = await login("employee");
    const day = MyDay.parse((await call("GET", "/me/today", { token: emp })).body);
    expect(day).toMatchObject({ deployment_id: SEED_IDS.exampleDeployment, supervisor_name: "Farai Ncube" });
    expect(day.work_area_name).toContain("North pit");
    expect(day.tasks.find((t) => t.key === "start_checklist")?.done).toBe(true);
    expect(day.alerts.every((a) => !a.kind.includes("cash"))).toBe(true);
    expect(day.progress?.cycles_accepted).toBe(230);
  });

  it("needs the start checklist before the end checklist, and a handover name", async () => {
    const emp = await login("employee");
    const db = api.runtime.db();
    db.checklists = [];
    const end = await call("POST", "/checklists", {
      token: emp,
      body: { kind: "end_of_shift", shift_id: shift, items: END_OF_SHIFT_ITEMS.map((i) => ({ key: i.key, ok: true })), handover_to_name: "Farai Ncube" },
    });
    expect(problemOf(end).code).toBe("SEQUENCE_VIOLATION");
    const start = await call("POST", "/checklists", {
      token: emp,
      body: { kind: "start_of_shift", shift_id: shift, items: START_OF_SHIFT_ITEMS.map((i) => ({ key: i.key, ok: true })), ppe_ok: false, ppe_missing: "Hard hat" },
    });
    expect(start.status).toBe(201);
    expect(db.notifications[0]?.title).toContain("PPE missing");
  });
});

describe("closing a section's shift (CQ-37, SCP-11)", () => {
  it("lists blockers and refuses to close until they are cleared", async () => {
    const sup = await login("supervisor");
    const check = ShiftCloseCheck.parse((await call("GET", `/shifts/${shift}/close-check?section_id=${SEED_IDS.sectionNorth}`, { token: sup })).body);
    expect(check.blockers.map((b) => b.kind)).toEqual(expect.arrayContaining(["machine_not_returned", "attendance_unmarked"]));
    const refused = await call("POST", `/shifts/${shift}/close`, { token: sup, body: { section_id: SEED_IDS.sectionNorth, handover_note: "All good" } });
    expect(refused.status).toBe(409);
    expect(problemOf(refused).code).toBe("SEQUENCE_VIOLATION");

    const db = api.runtime.db();
    for (const d of db.deployments) if (d.section_id === SEED_IDS.sectionNorth) d.status = "returned";
    for (const p of db.people.filter((x) => x.role === "employee" && x.section_ids.includes(SEED_IDS.sectionNorth))) {
      if (!db.attendance.some((a) => a.shift_id === shift && a.employee_id === p.id && a.status)) {
        db.attendance.push({ employee_id: p.id, shift_id: shift, status: "present", reason: null, marked_by_name: "Farai Ncube", marked_at: at("07:00") });
      }
    }
    const closed = ShiftCloseCheck.parse(
      (await call("POST", `/shifts/${shift}/close`, { token: sup, body: { section_id: SEED_IDS.sectionNorth, handover_note: "FL 01 parked, keys in office" } })).body,
    );
    expect(closed).toMatchObject({ closed_by_name: "Farai Ncube", handover_note: "FL 01 parked, keys in office" });
  });
});

describe("work area, expected output and resolving problems (CQ-39, CQ-41)", () => {
  it("resolves a breakdown, which clears the machine's broken state", async () => {
    const sup = await login("supervisor");
    const res = await call("POST", "/problem-reports/prb_tt02_tyre/resolve", { token: sup, body: { note: "Tyre changed at base" } });
    expect(ProblemReport.parse(res.body)).toMatchObject({ status: "resolved", resolved_by_name: "Farai Ncube" });
    const d = DashboardSummary.parse((await call("GET", `/dashboard?section_id=${SEED_IDS.sectionNorth}`, { token: sup })).body);
    expect(d.machines.items.find((m) => m.code === "TT 02")?.state).not.toBe("broken");
    const again = await call("POST", "/problem-reports/prb_tt02_tyre/resolve", { token: sup, body: { note: "x" } });
    expect(problemOf(again).code).toBe("SEQUENCE_VIOLATION");
  });

  it("gives the employee the work area the supervisor chose", async () => {
    const emp = await login("employee");
    expect(MyDay.parse((await call("GET", "/me/today", { token: emp })).body).work_area_name).toBe("North pit (block B)");
  });
});

describe("settings and people (CQ-42, CQ-43)", () => {
  it("lets the PM change a role's permissions; the server enforces them at once", async () => {
    const pm = await login("pm");
    const settings = SiteSettings.parse((await call("GET", "/settings", { token: pm })).body);
    const sup = settings.roles.find((r) => r.role === "supervisor");
    // SCP-10: supervisors can never be given fuel.issue.
    const refused = await call("PUT", "/settings/roles/supervisor", { token: pm, body: { permissions: [...(sup?.permissions ?? []), "fuel.issue"], version: settings.version } });
    expect(problemOf(refused).code).toBe("VALIDATION_ERROR");
    const without = (sup?.permissions ?? []).filter((p) => p !== "request.create");
    const saved = SiteSettings.parse((await call("PUT", "/settings/roles/supervisor", { token: pm, body: { permissions: without, version: settings.version } })).body);
    expect(saved.version).toBe(settings.version + 1);
    const supToken = await login("supervisor");
    const denied = await call("POST", "/shift-requests", { token: supToken, body: { section_id: SEED_IDS.sectionNorth, kind: "food", note: "Water" } });
    expect(denied.status).toBe(403);
    // A stale version is refused.
    const stale = await call("PUT", "/settings/roles/supervisor", { token: pm, body: { permissions: without, version: settings.version } });
    expect(problemOf(stale).code).toBe("VERSION_CONFLICT");
  });

  it("stops the PM recording fuel issues when the site setting is off (SCP-07)", async () => {
    const pm = await login("pm");
    const settings = SiteSettings.parse((await call("GET", "/settings", { token: pm })).body);
    await call("PUT", "/settings/operating-rules", { token: pm, body: { ...settings.operating_rules, pm_may_record_fuel_issue: false, version: settings.version } });
    const res = await call("POST", "/fuel/movements", {
      token: pm,
      body: { tank_id: SEED_IDS.mainTank, kind: "issue", litres: 20, equipment_id: SEED_IDS.fl01, occurred_at: at("18:00") },
    });
    expect(res.status).toBe(403);
  });

  it("reports each employee's attendance, hours and output separately", async () => {
    const pm = await login("pm");
    const list = Paginated(PersonPerformance).parse((await call("GET", "/people/performance", { token: pm })).body);
    const tinashe = list.items.find((p) => p.employee.name === "Tinashe Dube");
    expect(tinashe).toMatchObject({ deployments: 1, cycles_accepted: 230, measured_t: 520, simulated: true });
    expect(tinashe?.camera_estimate_t).toBe(552);
    const sup = await login("supervisor");
    expect((await call("GET", "/people/performance", { token: sup })).status).toBe(403);
  });
});

describe("accounts (CQ-50, ADD-22)", () => {
  it("lets a supervisor add employees to their sections only, and the PM add anyone but the platform team", async () => {
    const sup = await login("supervisor");
    const pm = await login("pm");
    const body = { name: "Rudo Mhlanga", role: "employee", section_ids: [SEED_IDS.sectionNorth], phone: "+263775550101", password: "start-here-1" };
    expect((await call("POST", "/users", { token: sup, body })).status).toBe(201);
    expect((await call("POST", "/users", { token: sup, body: { ...body, role: "supervisor", phone: "+263775550102" } })).status).toBe(403);
    expect(problemOf(await call("POST", "/users", { token: sup, body: { ...body, section_ids: ["sec_south"], phone: "+263775550103" } })).errors?.[0]?.message).toBe(
      "Not one of your sections",
    );
    expect((await call("POST", "/users", { token: pm, body: { ...body, role: "supervisor", phone: "+263775550104" } })).status).toBe(201);
    expect((await call("POST", "/users", { token: pm, body: { ...body, role: "platform_admin", phone: "+263775550105" } })).status).toBe(403);
    expect((await call("POST", "/users/usr_blessing/deactivate", { token: sup })).status).toBe(403);
  });
});
