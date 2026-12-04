import { Deployment, DeploymentEstimates, Equipment, Paginated, PRESTART_ITEMS, ProblemDetails } from "@mine360/schemas";
import { beforeEach, describe, expect, it } from "vitest";
import { SEED_IDS, shiftIdFor } from "./seed";
import { at, useMockApi, type CallResult } from "./test/harness";

const { call, login } = useMockApi();

const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);

/** A valid release body for EX 01 (free after the example deployment returned). */
function releaseBody(overrides: Record<string, unknown> = {}) {
  return {
    shift_id: shiftIdFor("2026-11-26"),
    section_id: SEED_IDS.sectionNorth,
    primary_equipment_id: SEED_IDS.ex01,
    operator_id: SEED_IDS.employee,
    support_equipment_ids: [SEED_IDS.tt02],
    planned_start_at: at("19:30"),
    planned_finish_at: at("23:00"),
    one_way_distance_km: 4,
    planned_working_h: 3,
    planned_idle_h: 0.5,
    fuel_at_release_l: 200,
    fuel_check_method: "Dipstick",
    departure_alert_after_min: 15,
    low_fuel_warning_margin_l: 10,
    ...overrides,
  };
}

const finished = { status: "measured", quantity: 120, unit: "t", method: "Truck count × 20 t" };

// ADD-07 gates support machines too: TT 02's tyre was changed and it passed a new check.
beforeEach(async () => {
  const token = await login("supervisor");
  const inspected = await call("POST", "/inspections", {
    token,
    body: { equipment_id: SEED_IDS.tt02, section_id: SEED_IDS.sectionNorth, inspected_at: at("07:00"), items: PRESTART_ITEMS.map((i) => ({ key: i.key, ok: true })) },
  });
  expect(inspected.status).toBe(201);
});

describe("BOOKING_CONFLICT (INV-06)", () => {
  it("rejects a machine already in an active deployment, on the exact field", async () => {
    const token = await login("supervisor");
    // FL 01 and TT 01 are booked by the released afternoon deployment.
    const res = await call("POST", "/deployments", {
      token,
      body: releaseBody({ primary_equipment_id: SEED_IDS.fl01, support_equipment_ids: [SEED_IDS.tt02, SEED_IDS.tt01] }),
    });
    expect(res.status).toBe(409);
    const problem = problemOf(res);
    expect(problem.code).toBe("BOOKING_CONFLICT");
    expect(problem.errors?.map((e) => e.field)).toEqual(["primary_equipment_id", "support_equipment_ids[1]"]);
    expect(problem.errors?.[0]?.message).toContain("FL 01");
  });

  it("books a free machine once, then rejects a second overlapping booking (machine and operator)", async () => {
    const token = await login("supervisor");
    const first = await call("POST", "/deployments", { token, body: releaseBody() });
    expect(first.status).toBe(201);
    const deployment = Deployment.parse(first.body);
    expect(deployment.status).toBe("released");
    expect(deployment.snapshot.id).toBe(SEED_IDS.ex01Profile); // INV-05 frozen copy

    const second = await call("POST", "/deployments", { token, body: releaseBody({ support_equipment_ids: [] }) });
    expect(second.status).toBe(409);
    expect(problemOf(second).errors?.map((e) => e.field)).toEqual(["primary_equipment_id", "operator_id"]);
  });
});

describe("SEQUENCE_VIOLATION (INV-07)", () => {
  const dep = SEED_IDS.releasedDeployment; // FL 01, released 14:30, not departed

  it("rejects work start before departure (status and time)", async () => {
    const token = await login("supervisor");
    const early = await call("POST", `/deployments/${dep}/start`, { token, body: { occurred_at: at("15:00") } });
    expect(early.status).toBe(409);
    expect(problemOf(early).code).toBe("SEQUENCE_VIOLATION");

    expect((await call("POST", `/deployments/${dep}/depart`, { token, body: { occurred_at: at("15:00") } })).status).toBe(200);
    const beforeDeparture = await call("POST", `/deployments/${dep}/start`, { token, body: { occurred_at: at("14:50") } });
    expect(beforeDeparture.status).toBe(409);
    expect(problemOf(beforeDeparture).errors?.[0]).toMatchObject({ field: "occurred_at" });
  });

  it("rejects departure before release", async () => {
    const token = await login("supervisor");
    const res = await call("POST", `/deployments/${dep}/depart`, { token, body: { occurred_at: at("14:00") } });
    expect(res.status).toBe(409);
    expect(problemOf(res).errors?.[0]?.field).toBe("occurred_at");
  });

  it("rejects return before finish (status and time)", async () => {
    const token = await login("supervisor");
    await call("POST", `/deployments/${dep}/depart`, { token, body: { occurred_at: at("15:00") } });
    await call("POST", `/deployments/${dep}/start`, { token, body: { occurred_at: at("15:10") } });
    const notFinished = await call("POST", `/deployments/${dep}/return`, { token, body: { occurred_at: at("17:00") } });
    expect(notFinished.status).toBe(409);
    expect(problemOf(notFinished).code).toBe("SEQUENCE_VIOLATION");

    const finish = await call("POST", `/deployments/${dep}/finish`, { token, body: { occurred_at: at("17:30"), measurement: finished } });
    expect(finish.status).toBe(200);
    const beforeFinish = await call("POST", `/deployments/${dep}/return`, { token, body: { occurred_at: at("17:20") } });
    expect(beforeFinish.status).toBe(409);
    expect(problemOf(beforeFinish).errors?.[0]?.field).toBe("occurred_at");

    const ok = await call("POST", `/deployments/${dep}/return`, { token, body: { occurred_at: at("18:00") } });
    expect(Deployment.parse(ok.body).status).toBe("returned");
  });

  it("rejects actions that are invalid for the status", async () => {
    const token = await login("pm");
    // The example deployment has returned.
    for (const [path, body] of [
      ["depart", { occurred_at: at("15:00") }],
      ["start", { occurred_at: at("15:00") }],
      ["pauses", { reason: "Tea", engine_running: false, started_at: at("15:00") }],
      ["finish", { occurred_at: at("15:00"), measurement: finished }],
    ] as const) {
      const res = await call("POST", `/deployments/${SEED_IDS.exampleDeployment}/${path}`, { token, body });
      expect(res.status, path).toBe(409);
      expect(problemOf(res).code).toBe("SEQUENCE_VIOLATION");
    }
  });

  it("requires a pause to end before finishing (INV-12 pause, then finish)", async () => {
    const token = await login("supervisor");
    await call("POST", `/deployments/${dep}/depart`, { token, body: { occurred_at: at("15:00") } });
    await call("POST", `/deployments/${dep}/start`, { token, body: { occurred_at: at("15:10") } });
    const pause = await call<{ id: string }>("POST", `/deployments/${dep}/pauses`, {
      token,
      body: { reason: "Waiting for trucks", engine_running: true, started_at: at("16:00") },
    });
    expect(pause.status).toBe(201);
    const whilePaused = await call("POST", `/deployments/${dep}/finish`, { token, body: { occurred_at: at("16:30"), measurement: finished } });
    expect(problemOf(whilePaused).code).toBe("SEQUENCE_VIOLATION");
    const resumed = await call("POST", `/deployments/${dep}/pauses/${pause.body.id}/end`, { token, body: { ended_at: at("16:20") } });
    expect(resumed.status).toBe(200);
    const finishedOk = await call("POST", `/deployments/${dep}/finish`, { token, body: { occurred_at: at("16:40"), measurement: finished } });
    expect(finishedOk.status).toBe(200);
  });
});

describe("MEASUREMENT_REQUIRED_OR_REASON (INV-10)", () => {
  it("rejects a finish with neither a measurement nor a reason", async () => {
    const token = await login("pm");
    const dep = SEED_IDS.southDeployment; // EX 02 is working
    const none = await call("POST", `/deployments/${dep}/finish`, { token, body: { occurred_at: at("16:00") } });
    expect(none.status).toBe(422);
    expect(problemOf(none).code).toBe("MEASUREMENT_REQUIRED_OR_REASON");

    const noMethod = await call("POST", `/deployments/${dep}/finish`, {
      token,
      body: { occurred_at: at("16:00"), measurement: { status: "measured", quantity: 300, unit: "t" } },
    });
    expect(problemOf(noMethod).errors).toEqual([{ field: "measurement.method", message: "Say how it was measured" }]);

    const noReason = await call("POST", `/deployments/${dep}/finish`, {
      token,
      body: { occurred_at: at("16:00"), measurement: { status: "not_measurable" } },
    });
    expect(problemOf(noReason).errors?.[0]?.field).toBe("measurement.reason_if_missing");
  });

  it("accepts status + reason and keeps the measured figure missing, never 0", async () => {
    const token = await login("pm");
    const dep = SEED_IDS.southDeployment;
    const res = await call("POST", `/deployments/${dep}/finish`, {
      token,
      body: { occurred_at: at("16:00"), measurement: { status: "not_yet_available", reason_if_missing: "Weighbridge down" } },
    });
    expect(res.status).toBe(200);
    const estimates = DeploymentEstimates.parse((await call("GET", `/deployments/${dep}/estimates`, { token })).body);
    expect(estimates.output.measured_t).toMatchObject({
      value: null,
      available: false,
      assumptions: ["Not measured — Weighbridge down"],
    });
  });
});

describe("TANK_MISMATCH (INV-04)", () => {
  const profile = {
    valid_from: at("18:00"),
    tank_capacity_l: 280,
    travel_fuel_l_per_km: 2,
    travel_speed_kmh: 5,
    working_fuel_l_per_h: 20,
    idle_fuel_l_per_h: 5,
    min_reserve_l: 40,
    figures_source: "Operator manual",
  };

  it("rejects operating figures whose tank differs from the register, and leaves the register alone", async () => {
    const token = await login("supervisor");
    const res = await call("POST", `/equipment/${SEED_IDS.ex01}/operating-profiles`, { token, body: profile });
    expect(res.status).toBe(422);
    const problem = problemOf(res);
    expect(problem.code).toBe("TANK_MISMATCH");
    expect(problem.detail).toContain("Project Manager");
    expect(problem.errors?.[0]?.field).toBe("tank_capacity_l");
    const machine = Equipment.parse((await call("GET", `/equipment/${SEED_IDS.ex01}`, { token })).body);
    expect(machine.tank_capacity_l).toBe(300);

    const okRes = await call("POST", `/equipment/${SEED_IDS.ex01}/operating-profiles`, { token, body: { ...profile, tank_capacity_l: 300 } });
    expect(okRes.status).toBe(201);
  });
});

describe("SECTION_FORBIDDEN (supervisor outside their sections)", () => {
  it("blocks Farai (North pit) from South pit deployments, attendance and releases", async () => {
    const token = await login("supervisor");
    const read = await call("GET", `/deployments/${SEED_IDS.southDeployment}`, { token });
    expect(read.status).toBe(403);
    expect(problemOf(read).code).toBe("SECTION_FORBIDDEN");

    const act = await call("POST", `/deployments/${SEED_IDS.southDeployment}/pauses`, {
      token,
      body: { reason: "Check", engine_running: false, started_at: at("16:00") },
    });
    expect(problemOf(act).code).toBe("SECTION_FORBIDDEN");

    const attendance = await call("PUT", `/shifts/${shiftIdFor("2026-11-26")}/attendance/usr_tapiwa`, {
      token,
      body: { status: "absent", reason: "Not seen" },
    });
    expect(problemOf(attendance).code).toBe("SECTION_FORBIDDEN");

    const release = await call("POST", "/deployments", { token, body: releaseBody({ section_id: SEED_IDS.sectionSouth }) });
    expect(problemOf(release).code).toBe("SECTION_FORBIDDEN");

    // Lists only show their own sections.
    const list = Paginated(Deployment).parse((await call("GET", "/deployments", { token })).body);
    expect(list.items.every((d) => d.section_id === SEED_IDS.sectionNorth)).toBe(true);
  });
});

describe("FORBIDDEN by role (INV-20)", () => {
  it("rejects actions the role does not have", async () => {
    const cases: [string, string, string, unknown][] = [
      ["employee", "POST", "/deployments", releaseBody()],
      ["boss", "POST", `/deployments/${SEED_IDS.releasedDeployment}/cancel`, { reason: "No" }],
      ["cashier", "GET", "/deployments", undefined],
      ["supervisor", "POST", `/cash-requests/cr_north_water/approve`, {}],
      ["storekeeper", "GET", "/platform/health", undefined],
    ];
    for (const [alias, method, path, body] of cases) {
      const res = await call(method, path, { token: await login(alias), body });
      expect(res.status, `${alias} ${method} ${path}`).toBe(403);
      expect(problemOf(res).code).toBe("FORBIDDEN");
    }
  });

  it("answers 401 UNAUTHENTICATED without a valid token", async () => {
    const res = await call("GET", "/deployments", { token: "not.a.token" });
    expect(res.status).toBe(401);
    expect(problemOf(res).code).toBe("UNAUTHENTICATED");
  });
});

describe("Idempotency replay (INV-09)", () => {
  it("replays the same response for the same key and body, without a second booking", async () => {
    const token = await login("supervisor");
    const key = "release-ex01-once";
    const first = await call("POST", "/deployments", { token, key, body: releaseBody() });
    const again = await call("POST", "/deployments", { token, key, body: releaseBody() });
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.body).toEqual(first.body);
    expect(again.headers.get("Idempotent-Replayed")).toBe("true");
    const list = Paginated(Deployment).parse((await call("GET", "/deployments?status=released", { token })).body);
    expect(list.items.filter((d) => d.primary_equipment.code === "EX 01")).toHaveLength(1);
  });

  it("rejects the same key with a different body", async () => {
    const token = await login("supervisor");
    const key = "release-ex01-twice";
    expect((await call("POST", "/deployments", { token, key, body: releaseBody() })).status).toBe(201);
    const changed = await call("POST", "/deployments", { token, key, body: releaseBody({ fuel_at_release_l: 150 }) });
    expect(changed.status).toBe(422);
    expect(problemOf(changed).code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("requires the header on mutating requests, and lets a rejected submission be fixed and resent", async () => {
    const token = await login("supervisor");
    const missing = await call("POST", "/deployments", { token, key: null, body: releaseBody() });
    expect(missing.status).toBe(400);

    const key = "fix-and-resend";
    const conflict = await call("POST", "/deployments", { token, key, body: releaseBody({ primary_equipment_id: SEED_IDS.fl01 }) });
    expect(conflict.status).toBe(409);
    expect((await call("POST", "/deployments", { token, key, body: releaseBody() })).status).toBe(201);
  });
});

describe("Cancel only before departure (INV-08)", () => {
  it("needs a reason, frees the bookings, and is refused after departure", async () => {
    const token = await login("supervisor");
    const dep = SEED_IDS.releasedDeployment;
    const noReason = await call("POST", `/deployments/${dep}/cancel`, { token, body: { reason: "  " } });
    expect(problemOf(noReason).code).toBe("VALIDATION_ERROR");
    expect(problemOf(noReason).errors?.[0]?.field).toBe("reason");

    const cancelled = await call("POST", `/deployments/${dep}/cancel`, { token, body: { reason: "Loader hydraulic leak" } });
    expect(Deployment.parse(cancelled.body)).toMatchObject({ status: "cancelled", cancel_reason: "Loader hydraulic leak" });
    // FL 01 can be booked again.
    const rebook = await call("POST", "/deployments", {
      token,
      body: releaseBody({ primary_equipment_id: SEED_IDS.fl01, operator_id: "usr_tafadzwa", support_equipment_ids: [SEED_IDS.tt01] }),
    });
    expect(rebook.status).toBe(201);
    const departedId = Deployment.parse(rebook.body).id;
    await call("POST", `/deployments/${departedId}/depart`, { token, body: { occurred_at: at("19:00") } });
    const late = await call("POST", `/deployments/${departedId}/cancel`, { token, body: { reason: "Too late" } });
    expect(late.status).toBe(409);
    expect(problemOf(late).code).toBe("SEQUENCE_VIOLATION");
  });
});

describe("Correction self-approval is blocked (INV-21)", () => {
  it("refuses the requester, accepts another approver, and never edits the record in place", async () => {
    const cor = SEED_IDS.pendingCorrection; // requested by Farai
    const own = await call("POST", `/corrections/${cor}/decision`, {
      token: await login("supervisor"),
      body: { decision: "accepted", note: "Mine" },
    });
    expect(own.status).toBe(403);
    expect(problemOf(own).code).toBe("FORBIDDEN");

    const pm = await login("pm");
    const decided = await call("POST", `/corrections/${cor}/decision`, { token: pm, body: { decision: "accepted", note: "Matches the gate log" } });
    expect(decided.status).toBe(200);
    expect(decided.body).toMatchObject({ decision: "accepted", decided_by_name: "Tatenda Moyo", requested_by_name: "Farai Ncube" });

    const timeline = await call<{ id: string; occurred_at: string }[]>("GET", `/deployments/${SEED_IDS.exampleDeployment}/timeline`, { token: pm });
    expect(timeline.body.find((e) => e.id === "ev_ex01_start")?.occurred_at).toBe(at("08:15"));

    const twice = await call("POST", `/corrections/${cor}/decision`, { token: pm, body: { decision: "rejected", note: "Changed my mind" } });
    expect(problemOf(twice).code).toBe("SEQUENCE_VIOLATION");
  });
});
