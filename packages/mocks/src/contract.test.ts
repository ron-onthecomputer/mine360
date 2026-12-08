import {
  Attendance,
  Camera,
  CashRequest,
  ClockEvent,
  Correction,
  CostPerTonne,
  CvObservation,
  Deployment,
  DeploymentEstimates,
  DeploymentEvent,
  Equipment,
  FuelMovement,
  FuelReconRow,
  FuelTank,
  Geofence,
  MaterialRecord,
  Me,
  Notification,
  OperatingProfile,
  OverviewSummary,
  Paginated,
  PlatformHealth,
  PlatformUser,
  Tenant,
  AuditEntry,
  FeatureFlag,
  ProblemDetails,
  ProductionFunnel,
  Section,
  Shift,
  Track,
} from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SEED_IDS, shiftIdFor } from "./seed";
import { useMockApi } from "./test/harness";

const { call, login } = useMockApi();
const shift = shiftIdFor("2026-11-26");

/** [user alias, GET path, schema] for every read endpoint in the contract. */
const READS: [string, string, z.ZodType][] = [
  ["manager", "/me", Me],
  ["manager", "/equipment", Paginated(Equipment)],
  ["manager", `/equipment/${SEED_IDS.ex01}`, Equipment],
  ["manager", `/equipment/${SEED_IDS.ex01}/operating-profiles`, Paginated(OperatingProfile)],
  ["manager", "/shifts", Paginated(Shift)],
  ["manager", `/shifts/${shift}`, Shift],
  ["farai", "/sections", Paginated(Section)],
  ["manager", `/shifts/${shift}/attendance`, Paginated(Attendance)],
  ["manager", `/clock-events?employee_id=${SEED_IDS.employee}`, Paginated(ClockEvent)],
  ["manager", `/deployments?shift_id=${shift}`, Paginated(Deployment)],
  ["manager", `/deployments/${SEED_IDS.exampleDeployment}`, Deployment],
  ["manager", `/deployments/${SEED_IDS.exampleDeployment}/timeline`, z.array(DeploymentEvent)],
  ["manager", `/deployments/${SEED_IDS.southDeployment}/estimates`, DeploymentEstimates],
  ["manager", `/deployments/${SEED_IDS.releasedDeployment}/estimates`, DeploymentEstimates],
  ["manager", "/geofences", Paginated(Geofence)],
  ["manager", `/equipment/${SEED_IDS.ex01}/track?from=2026-11-26T05:00:00Z&to=2026-11-26T13:00:00Z`, Track],
  ["manager", "/cameras", Paginated(Camera)],
  ["manager", "/cv/observations?status=needs_review", Paginated(CvObservation)],
  ["manager", "/fuel/tanks", Paginated(FuelTank)],
  ["manager", "/fuel/movements", Paginated(FuelMovement)],
  ["manager", "/fuel/reconciliation", Paginated(FuelReconRow)],
  ["manager", "/cash-requests", Paginated(CashRequest)],
  ["manager", "/material-records", Paginated(MaterialRecord)],
  ["manager", "/production/funnel", ProductionFunnel],
  ["manager", "/reports/cost-per-tonne", CostPerTonne],
  ["manager", "/corrections", Paginated(Correction)],
  ["manager", "/notifications", Paginated(Notification)],
  ["boss", "/overview", OverviewSummary],
  ["admin", "/platform/health", PlatformHealth],
  ["admin", "/platform/tenants", Paginated(Tenant)],
  ["admin", "/platform/users?tenant_id=ten_riverbed", Paginated(PlatformUser)],
  ["admin", "/platform/audit?q=released", Paginated(AuditEntry)],
  ["admin", "/platform/feature-flags", Paginated(FeatureFlag)],
];

describe("every read endpoint returns data that passes its Zod schema", () => {
  it.each(READS)("%s GET %s", async (alias, path, schema) => {
    const token = await login(alias);
    const res = await call("GET", path, { token });
    expect(res.status).toBe(200);
    const parsed = schema.safeParse(res.body);
    expect(parsed.success ? [] : parsed.error.issues).toEqual([]);
  });
});

describe("seed content (CLAUDE.md §8)", () => {
  it("has the Riverbed cast, machines, ~20 notifications and three geofence kinds", async () => {
    const token = await login("manager");
    const equipment = Paginated(Equipment).parse((await call("GET", "/equipment", { token })).body);
    expect(equipment.items.map((e) => e.code)).toEqual(["EX 01", "EX 02", "FL 01", "GEN 01", "TT 01", "TT 02", "TT 03", "WP 01"]); // ADD-51: wash plant and generator
    const attendance = Paginated(Attendance).parse((await call("GET", `/shifts/${shift}/attendance`, { token })).body);
    expect(attendance.items.length).toBeGreaterThanOrEqual(9);
    const notifications = Paginated(Notification).parse((await call("GET", "/notifications?limit=200", { token })).body);
    expect(notifications.items.length).toBe(20);
    const geofences = Paginated(Geofence).parse((await call("GET", "/geofences", { token })).body);
    expect(geofences.items.map((g) => g.kind)).toEqual(expect.arrayContaining(["base_camp", "wash_plant", "stockpile"]));
    const cameras = Paginated(Camera).parse((await call("GET", "/cameras", { token })).body);
    expect(cameras.items.every((c) => c.simulated)).toBe(true); // INV-25
  });

  it("lists the whole crew, with unmarked people as status null (ADD-37: a Site manager sees every section)", async () => {
    const token = await login("farai");
    const list = Paginated(Attendance).parse((await call("GET", `/shifts/${shift}/attendance`, { token })).body);
    const names = list.items.map((a) => a.employee.name);
    expect(names).toContain("Rumbidzai Nyathi");
    expect(names).toContain("Nomsa Ndlovu"); // South pit
    const rumbi = list.items.find((a) => a.employee.name === "Rumbidzai Nyathi");
    expect(rumbi).toMatchObject({ status: null, marked_by_name: null });
    expect(rumbi?.clock_in ?? null).toBeNull(); // ADD-40: waiting for the Site manager to clock her in
    const sections = Paginated(Section).parse((await call("GET", "/sections", { token })).body);
    expect(sections.items.map((s) => s.name)).toEqual(["North pit", "South pit"]);
  });

  it("keeps each departure source as its own event (INV-01, INV-02)", async () => {
    const token = await login("manager");
    const res = await call("GET", `/deployments/${SEED_IDS.exampleDeployment}/timeline`, { token });
    const events = z.array(DeploymentEvent).parse(res.body);
    expect(events.map((e) => [e.kind, e.source])).toEqual([
      ["released", "manual"],
      ["departed", "camera"],
      ["departed", "manual"],
      ["work_started", "manual"],
      ["paused", "manual"],
      ["resumed", "manual"],
      ["finished", "manual"],
      ["returned", "camera"],
    ]);
  });

  it("has the example cash request: $200 released, $180 verified, $20 returned (INV-17)", async () => {
    const token = await login("manager");
    const list = Paginated(CashRequest).parse((await call("GET", "/cash-requests", { token })).body);
    const example = list.items.find((c) => c.id === SEED_IDS.exampleCashRequest);
    expect(example).toMatchObject({
      released: { amount: "200.00" },
      verified: { amount: "180.00" },
      returned: { amount: "20.00" },
      unexplained: { amount: "0.00" },
      state: "accounted",
    });
    expect(list.items.find((c) => c.id === "cr_south_welding")?.unexplained.amount).toBe("60.00");
  });

  it("has the production funnel: 520 t stockpiled and fed, 500 t processed, 36 g gold (INV-16, ADD-45)", async () => {
    const token = await login("manager");
    const funnel = ProductionFunnel.parse((await call("GET", "/production/funnel", { token })).body);
    expect(funnel.stages).toEqual([
      { stage: "excavated", quantity: 520, unit: "t" },
      { stage: "loaded_to_tipper", quantity: null, unit: "t" },
      { stage: "stockpiled", quantity: 520, unit: "t" },
      { stage: "plant_fed", quantity: 520, unit: "t" },
      { stage: "processed", quantity: 500, unit: "t" },
      { stage: "gold_recovered", quantity: 36, unit: "g" },
    ]);
  });

  it("answers unknown routes with a 404 Problem Details", async () => {
    const token = await login("manager");
    const res = await call("GET", "/nope", { token });
    expect(res.status).toBe(404);
    expect(ProblemDetails.parse(res.body).code).toBe("NOT_FOUND");
  });

  it("puts the period and the record limit in the first CSV rows (INV-26)", async () => {
    const token = await login("manager");
    const res = await call<string>("GET", "/reports/equipment?format=csv", { token });
    expect(res.status).toBe(200);
    const [period, limit] = res.body.split("\n");
    expect(period).toMatch(/^Period \(Africa\/Harare\),2026-11-26 00:00 to 2026-11-27 00:00/);
    expect(limit).toMatch(/^Record limit,200 \(3 of 3 records included\)/);
    expect(res.body).toContain("552 (simulated)");
  });
});
