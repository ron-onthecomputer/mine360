/**
 * Seed data: the client's fictional Riverbed example shift (CLAUDE.md §8) plus extra workers,
 * machines and records for realism. All times are built from the mock clock's Harare date, so
 * "today" is always today. Names, phones and emails are fictional; password "demo" is mocks only.
 */
import { moneyCheck } from "./fuel-pricing";
import type { MockCleanProduction, MockWashPlantTarget } from "./wash-plant";
import type { MockHireEntry, MockHireMoney } from "./hire";
import type { MockKitchenItem, MockKitchenMovement, MockMealPlan } from "./kitchen";
import { snapshotRun } from "./payroll";
import { assessApproval } from "./approvals";
import { HISTORY_DAYS, HISTORY_OUTPUT, historyIssuedLitres, historyPlanLitres } from "./history";
import type {
  HireAgreement,
  PayTerms,
  Stockpile,
  WashPlantRun,
  BudgetCategory,
  Camera,
  CashBudgetCheck,
  CashEvent,
  CashRequest,
  ClockEvent,
  Correction,
  Deployment,
  FeatureFlag,
  FuelMovement,
  FuelReconRow,
  Geofence,
  Inspection,
  MaterialRecord,
  Money,
  Notification,
  OperatingProfile,
  Receipt,
} from "@mine360/schemas";
import { PRESTART_ITEMS, START_OF_SHIFT_ITEMS } from "@mine360/schemas";
import { ROLE_PERMISSIONS } from "./auth";
import { addDays, addMinutes, addSeconds, harareDate, harareTime, periodLabel, type Clock } from "./clock";
import type {
  AttendanceRow,
  MockBudgetLine,
  MockBudgetPlan,
  MockDailyPlan,
  MockOreGrading,
  MockTaskPlan,
  MockTripCount,
  MockDb,
  MockDeploymentEvent,
  MockEquipment,
  MockObservation,
  Person,
  Section,
} from "./types";

/** Stable ids used by tests and demo scripts. */
export const SEED_IDS = {
  tenant: "ten_riverbed",
  site: "site_riverbed",
  sectionNorth: "sec_north",
  sectionSouth: "sec_south",
  boss: "usr_simba",
  /** ADD-61: a second executive, so a request above the limit can get two different approvals. */
  boss2: "usr_ruvimbo",
  pm: "usr_tatenda",
  supervisor: "usr_farai",
  supervisorSouth: "usr_blessing",
  employee: "usr_tinashe",
  storekeeper: "usr_chipo",
  cashier: "usr_nyasha",
  admin: "usr_tendai",
  ex01: "eq_ex01",
  fl01: "eq_fl01",
  tt01: "eq_tt01",
  tt02: "eq_tt02",
  ex02: "eq_ex02",
  tt03: "eq_tt03",
  wp01: "eq_wp01",
  gen01: "eq_gen01",
  ex01Profile: "op_ex01_v1",
  /** The client's completed example deployment (EX 01, returned). */
  exampleDeployment: "dep_ex01",
  /** Released, not departed (can be cancelled). FL 01 + TT 01, North pit. */
  releasedDeployment: "dep_fl01",
  /** Working, South pit (outside Farai's sections). */
  southDeployment: "dep_ex02",
  exampleCashRequest: "cr_ex01_hose",
  pendingCorrection: "cor_ex01_start",
  mainTank: "tank_main",
  cameraGate: "cam_gate",
  cameraEx01: "cam_ex01",
  cameraEx02: "cam_ex02",
} as const;

export const shiftIdFor = (date: string) => `shf_${date.replace(/-/g, "_")}`;

/* ------------------------------------------------------------------------------------------ */
/* Geometry                                                                                   */
/* ------------------------------------------------------------------------------------------ */

const KM_PER_DEG_LAT = 110.574;
const KM_PER_DEG_LON = 106.4; // at latitude ≈ 17.1° S

export const BASE_CAMP = { lat: -17.1, lon: 31.05 } as const;

export const PLACES = {
  baseCamp: BASE_CAMP,
  fuelBay: { lat: -17.0995, lon: 31.0505 },
  northPit: { lat: -17.082, lon: 31.082 }, // ≈ 4 km from camp (EX 01 one-way distance)
  washPlant: { lat: -17.1, lon: 31.0876 }, // 4 km east of camp (§8)
  stockpile: { lat: -17.0975, lon: 31.0845 },
  southPit: { lat: -17.124, lon: 31.062 }, // ≈ 3 km from camp (EX 02)
} as const;

function rect(center: { lat: number; lon: number }, halfNsKm: number, halfEwKm: number) {
  const dLat = halfNsKm / KM_PER_DEG_LAT;
  const dLon = halfEwKm / KM_PER_DEG_LON;
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  const ring = [
    [r(center.lon - dLon), r(center.lat - dLat)],
    [r(center.lon + dLon), r(center.lat - dLat)],
    [r(center.lon + dLon), r(center.lat + dLat)],
    [r(center.lon - dLon), r(center.lat + dLat)],
    [r(center.lon - dLon), r(center.lat - dLat)],
  ];
  return { type: "Polygon", coordinates: [ring] };
}

/** Great-circle distance in km. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** The site boundary used for clock-in checks: within 6 km of base camp. */
export const SITE_RADIUS_KM = 6;

/* ------------------------------------------------------------------------------------------ */
/* Helpers                                                                                    */
/* ------------------------------------------------------------------------------------------ */

/** Small deterministic pseudo-random generator so every reset gives the same data. */
function lcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const usd = (amount: string): Money => ({ amount, currency: "USD" });
const CATEGORY_NAMES: Record<BudgetCategory, string> = { fuel: "Fuel", food: "Food", parts: "Parts", ppe: "PPE", transport: "Transport", other: "Other", salaries: "Salaries" };

function receiptImage(label: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="420" viewBox="0 0 320 420">` +
    `<rect width="320" height="420" fill="#fffdf5" stroke="#333"/>` +
    `<text x="20" y="40" font-family="monospace" font-size="18">RECEIPT (mock)</text>` +
    `<text x="20" y="80" font-family="monospace" font-size="14">${label}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/* ------------------------------------------------------------------------------------------ */
/* Seed                                                                                       */
/* ------------------------------------------------------------------------------------------ */

/** CQ-72: every seeded cash request gets its version and approval status (ADD-60). */
function withApprovals(db: MockDb): MockDb {
  const idOf = (name: string) => db.people.find((p) => p.name === name)?.id ?? name;
  for (const request of db.cashRequests) {
    request.version = 1;
    request.supplier ??= null;
    const given = request.events
      .filter((e) => e.kind === "approved" && e.actor_name !== "System")
      .map((e) => ({ by_id: idOf(e.actor_name), by_name: e.actor_name, at: e.occurred_at, version: 1 }));
    request.approval = assessApproval(db, request, given);
  }
  return db;
}

export function createSeed(clock: Clock): MockDb {
  return withApprovals(buildSeed(clock));
}

function buildSeed(clock: Clock): MockDb {
  const now = clock();
  const today = harareDate(now);
  const yesterday = addDays(today, -1);
  const t = (hhmm: string, s = 0) => harareTime(today, hhmm, s);
  const y = (hhmm: string) => harareTime(yesterday, hhmm);
  const ids = SEED_IDS;

  const sections: Section[] = [
    { id: ids.sectionNorth, name: "North pit", supervisor_id: ids.supervisor },
    { id: ids.sectionSouth, name: "South pit", supervisor_id: ids.supervisorSouth },
  ];
  const allSections = sections.map((s) => s.id);

  const login = (alias: string, n: number) => ({
    email: `${alias}@riverbed.example`,
    phone: `+263 77 100 00${String(n).padStart(2, "0")}`,
    alias,
  });

  const people: Person[] = [
    // Demo users: one per role.
    { id: ids.boss, name: "Simba Mutasa", role: "boss", section_ids: allSections, job: "Owner", login: login("boss", 1) },
    // ADD-61: a second executive (any two executives approve above the limit; no lead executive).
    { id: ids.boss2, name: "Ruvimbo Sithole", role: "boss", section_ids: allSections, job: "Director", login: login("boss2", 9) },
    // ADD-37: one Site manager role replaces the Project Manager and the section supervisor. Farai is
    // a second Site manager, so a request one makes can be decided by the other (INV-21).
    { id: ids.pm, name: "Tatenda Moyo", role: "site_manager", section_ids: allSections, job: "Site manager", login: login("manager", 2) },
    { id: ids.supervisor, name: "Farai Ncube", role: "site_manager", section_ids: allSections, job: "Site manager", login: login("farai", 3) },
    { id: ids.employee, name: "Tinashe Dube", role: "employee", section_ids: [ids.sectionNorth], job: "Excavator operator", login: login("employee", 4) },
    { id: ids.storekeeper, name: "Chipo Sibanda", role: "storekeeper", section_ids: allSections, job: "Storekeeper", login: login("storekeeper", 5) },
    { id: ids.cashier, name: "Nyasha Gumbo", role: "cashier", section_ids: allSections, job: "Cashier", login: login("cashier", 6) },
    { id: ids.admin, name: "Tendai Mhlanga", role: "platform_admin", section_ids: [], job: "Mine360 platform team", login: login("admin", 7) },
    // ADD-49: the gate guard counts tipper trips per stockpile.
    { id: "usr_kudzai", name: "Kudzai Nhamo", role: "guard", section_ids: allSections, job: "Gate guard", login: login("guard", 8) },
    // additions.md §L (CQ-85): the cook records meals in the Employee app.
    { id: "usr_rudo", name: "Rudo Chikwanha", role: "cook", section_ids: allSections, job: "Cook", login: login("cook", 10) },
    // Other staff (no sign-in).
    { id: ids.supervisorSouth, name: "Blessing Zulu", role: "site_manager", section_ids: allSections, job: "Site manager" },
    { id: "usr_tafadzwa", name: "Tafadzwa Chirwa", role: "employee", section_ids: [ids.sectionNorth], job: "Loader operator" },
    { id: "usr_kuda", name: "Kudakwashe Marufu", role: "employee", section_ids: [ids.sectionNorth], job: "Tipper driver" },
    { id: "usr_rumbi", name: "Rumbidzai Nyathi", role: "employee", section_ids: [ids.sectionNorth], job: "Tipper driver" },
    { id: "usr_takudzwa", name: "Takudzwa Banda", role: "employee", section_ids: [ids.sectionNorth], job: "General hand" },
    { id: "usr_precious", name: "Precious Mapfumo", role: "employee", section_ids: [ids.sectionNorth], job: "Sampler" },
    { id: "usr_munya", name: "Munyaradzi Phiri", role: "employee", section_ids: [ids.sectionNorth], job: "General hand" },
    { id: "usr_tapiwa", name: "Tapiwa Mlambo", role: "employee", section_ids: [ids.sectionSouth], job: "Excavator operator" },
    { id: "usr_nomsa", name: "Nomsa Ndlovu", role: "employee", section_ids: [ids.sectionSouth], job: "Tipper driver" },
  ];

  const equipment: MockEquipment[] = [
    { id: ids.ex01, code: "EX 01", category: "excavator", make_model: "CAT 320", tank_capacity_l: 300, status: "available", version: 3, section_id: ids.sectionNorth },
    { id: ids.fl01, code: "FL 01", category: "loader", make_model: "CAT 950", tank_capacity_l: 250, status: "deployed", version: 2, section_id: ids.sectionNorth },
    { id: ids.tt01, code: "TT 01", category: "tipper", make_model: "Sinotruk Howo 371", tank_capacity_l: 400, status: "deployed", version: 2, section_id: ids.sectionNorth, designed_capacity_t: 20 },
    { id: ids.tt02, code: "TT 02", category: "tipper", make_model: "Sinotruk Howo 371", tank_capacity_l: 400, status: "available", version: 2, section_id: ids.sectionNorth, designed_capacity_t: 20 },
    { id: ids.ex02, code: "EX 02", category: "excavator", make_model: "Komatsu PC200", tank_capacity_l: 300, status: "deployed", version: 1, section_id: ids.sectionSouth },
    { id: ids.tt03, code: "TT 03", category: "tipper", make_model: "FAW J6", tank_capacity_l: 350, status: "deployed", version: 1, section_id: ids.sectionSouth, designed_capacity_t: 15 },
    // ADD-51: the wash plant and the camp generator use fuel too, so they are in the fuel plan.
    { id: ids.wp01, code: "WP 01", category: "wash_plant", make_model: "Trommel wash plant 50 t/h", tank_capacity_l: 400, status: "available", version: 1, section_id: ids.sectionNorth },
    { id: ids.gen01, code: "GEN 01", category: "generator", make_model: "Perkins 60 kVA", tank_capacity_l: 200, status: "available", version: 1, section_id: ids.sectionNorth },
  ];

  const profileFrom = addDays(today, -25);
  const profileBase = {
    valid_from: harareTime(profileFrom, "06:00"),
    created_at: harareTime(profileFrom, "06:00"),
    checked_by_name: "Tatenda Moyo",
  };
  const ex01Profile: OperatingProfile = {
    ...profileBase,
    id: ids.ex01Profile,
    equipment_id: ids.ex01,
    tank_capacity_l: 300,
    bucket_size_m3: 2,
    typical_fill_pct: 80,
    travel_fuel_l_per_km: 2,
    travel_speed_kmh: 5,
    working_fuel_l_per_h: 20,
    idle_fuel_l_per_h: 5,
    normal_cycle_s: 60,
    min_reserve_l: 40,
    material_density_t_per_m3: 1.5,
    figures_source: "Manufacturer sheet, checked against 3 shifts",
  };
  const profiles: OperatingProfile[] = [
    {
      ...ex01Profile,
      id: "op_ex01_v0",
      valid_from: harareTime(addDays(today, -90), "06:00"),
      created_at: harareTime(addDays(today, -90), "06:00"),
      working_fuel_l_per_h: 22,
      normal_cycle_s: 65,
      figures_source: "Manufacturer sheet",
    },
    ex01Profile,
    {
      ...profileBase, id: "op_fl01_v1", equipment_id: ids.fl01, tank_capacity_l: 250, bucket_size_m3: 3, typical_fill_pct: 85,
      travel_fuel_l_per_km: 2.5, travel_speed_kmh: 10, working_fuel_l_per_h: 18, idle_fuel_l_per_h: 4, normal_cycle_s: 45,
      min_reserve_l: 35, material_density_t_per_m3: 1.5, figures_source: "Manufacturer sheet",
    },
    ...[ids.tt01, ids.tt02].map((equipmentId, i): OperatingProfile => ({
      ...profileBase, id: `op_tt0${i + 1}_v1`, equipment_id: equipmentId, tank_capacity_l: 400, bucket_size_m3: null,
      typical_fill_pct: null, travel_fuel_l_per_km: 0.45, travel_speed_kmh: 25, working_fuel_l_per_h: 8, idle_fuel_l_per_h: 3,
      normal_cycle_s: null, min_reserve_l: 50, material_density_t_per_m3: null, figures_source: "Fleet average, last 30 days",
    })),
    {
      ...profileBase, id: "op_ex02_v1", equipment_id: ids.ex02, tank_capacity_l: 300, bucket_size_m3: 2, typical_fill_pct: 80,
      travel_fuel_l_per_km: 2, travel_speed_kmh: 5, working_fuel_l_per_h: 22, idle_fuel_l_per_h: 5, normal_cycle_s: 65,
      min_reserve_l: 40, material_density_t_per_m3: 1.5, figures_source: "Manufacturer sheet",
    },
    {
      ...profileBase, id: "op_tt03_v1", equipment_id: ids.tt03, tank_capacity_l: 350, bucket_size_m3: null, typical_fill_pct: null,
      travel_fuel_l_per_km: 0.5, travel_speed_kmh: 25, working_fuel_l_per_h: 8, idle_fuel_l_per_h: 3, normal_cycle_s: null,
      min_reserve_l: 50, material_density_t_per_m3: null, figures_source: "Fleet average, last 30 days",
    },
  ];
  const profileOf = (id: string) => {
    const p = profiles.find((x) => x.id === id);
    if (!p) throw new Error(`Seed profile ${id} missing`);
    return p;
  };

  const shifts = [
    {
      id: shiftIdFor(today), date: today, kind: "day" as const, starts_at: t("06:00"), ends_at: t("18:00"), site_id: ids.site,
      section_ids: allSections, target_t: 1100,
      section_targets: [{ section_id: ids.sectionNorth, target_t: 600 }, { section_id: ids.sectionSouth, target_t: 500 }],
      targets_set_by_name: "Tatenda Moyo", targets_set_at: y("16:05"),
      notes: "North pit block B with EX 01. Wash plant feed from 09:00.", planned_by_name: "Farai Ncube",
    },
    {
      id: shiftIdFor(yesterday), date: yesterday, kind: "day" as const, starts_at: y("06:00"), ends_at: y("18:00"), site_id: ids.site,
      section_ids: allSections, target_t: 1000, section_targets: [], targets_set_by_name: "Tatenda Moyo", targets_set_at: null,
      notes: null, planned_by_name: "Farai Ncube",
    },
  ];
  const shiftId = shiftIdFor(today);

  /* ---------------------------------- deployments ---------------------------------------- */

  const deployments: Deployment[] = [
    {
      id: ids.exampleDeployment, shift_id: shiftId, section_id: ids.sectionNorth,
      primary_equipment: { id: ids.ex01, code: "EX 01" }, operator: { id: ids.employee, name: "Tinashe Dube" },
      support_equipment: [
        { id: ids.fl01, code: "FL 01", role: "loader" },
        { id: ids.tt01, code: "TT 01", role: "truck" },
        { id: ids.tt02, code: "TT 02", role: "truck" },
      ],
      support_unavailable_reason: null, status: "returned",
      planned_start_at: t("07:00"), planned_finish_at: t("14:00"),
      one_way_distance_km: 4, planned_working_h: 4, planned_idle_h: 1, fuel_at_release_l: 240,
      fuel_check_method: "Dipstick", departure_alert_after_min: 15, low_fuel_warning_margin_l: 10, cancel_reason: null,
      work_area: { id: "gf_north_pit", name: "North pit (block B)" }, supervisor_expected_t: 576,
      snapshot: ex01Profile, // INV-05: frozen copy at release
    },
    {
      id: ids.releasedDeployment, shift_id: shiftId, section_id: ids.sectionNorth,
      primary_equipment: { id: ids.fl01, code: "FL 01" }, operator: { id: "usr_tafadzwa", name: "Tafadzwa Chirwa" },
      support_equipment: [{ id: ids.tt01, code: "TT 01", role: "truck" }],
      support_unavailable_reason: "TT 02 kept at base for tyre change", status: "released",
      planned_start_at: t("14:45"), planned_finish_at: t("17:30"),
      one_way_distance_km: 1.5, planned_working_h: 2.5, planned_idle_h: 0.5, fuel_at_release_l: 180,
      fuel_check_method: "Gauge", departure_alert_after_min: 15, low_fuel_warning_margin_l: 10, cancel_reason: null,
      work_area: { id: "gf_north_pit", name: "North pit (block B)" }, supervisor_expected_t: 150,
      snapshot: profileOf("op_fl01_v1"),
    },
    {
      id: ids.southDeployment, shift_id: shiftId, section_id: ids.sectionSouth,
      primary_equipment: { id: ids.ex02, code: "EX 02" }, operator: { id: "usr_tapiwa", name: "Tapiwa Mlambo" },
      support_equipment: [{ id: ids.tt03, code: "TT 03", role: "truck" }],
      support_unavailable_reason: null, status: "working",
      planned_start_at: t("06:45"), planned_finish_at: t("15:00"),
      one_way_distance_km: 3, planned_working_h: 6, planned_idle_h: 1, fuel_at_release_l: 200,
      fuel_check_method: "Dipstick", departure_alert_after_min: 15, low_fuel_warning_margin_l: 10, cancel_reason: null,
      work_area: { id: "gf_south_pit", name: "South pit" }, supervisor_expected_t: 700,
      snapshot: profileOf("op_ex02_v1"),
    },
  ];

  const ev = (
    id: string, deploymentId: string, kind: MockDeploymentEvent["kind"], occurred: string,
    source: MockDeploymentEvent["source"], reporter: string | null, payload: Record<string, unknown> = {},
    cameraObservationId: string | null = null,
  ): MockDeploymentEvent => ({
    id, deployment_id: deploymentId, kind, occurred_at: occurred,
    recorded_at: source === "manual" ? addMinutes(occurred, 1) : addSeconds(occurred, 6),
    source, reported_by_name: reporter, camera_observation_id: cameraObservationId, payload,
  });

  const exampleMeasurement = {
    status: "measured" as const, quantity: 520, unit: "t" as const,
    method: "Weighbridge tickets (TT 01, TT 02)", reason_if_missing: null, measured_by_name: "Farai Ncube",
  };

  // INV-01/02: each time is its own event with its own source; departure has two sources.
  const events: MockDeploymentEvent[] = [
    ev("ev_ex01_released", ids.exampleDeployment, "released", t("07:00"), "manual", "Farai Ncube"),
    ev("ev_ex01_departed_cam", ids.exampleDeployment, "departed", t("07:18"), "camera", null, {}, "obs_ex01_departure"),
    ev("ev_ex01_departed_manual", ids.exampleDeployment, "departed", t("07:20"), "manual", "Farai Ncube", { note: "Saw it pass the gate" }),
    ev("ev_ex01_start", ids.exampleDeployment, "work_started", t("08:15"), "manual", "Farai Ncube"),
    ev("ev_ex01_paused", ids.exampleDeployment, "paused", t("10:30"), "manual", "Farai Ncube",
      { pause_id: "pse_ex01_1", reason: "Hydraulic hose check", engine_running: false }),
    ev("ev_ex01_resumed", ids.exampleDeployment, "resumed", t("10:45"), "manual", "Farai Ncube", { pause_id: "pse_ex01_1" }),
    ev("ev_ex01_finished", ids.exampleDeployment, "finished", t("13:15"), "manual", "Farai Ncube", { measurement: exampleMeasurement }),
    ev("ev_ex01_returned", ids.exampleDeployment, "returned", t("14:05"), "camera", null, {}, "obs_ex01_return"),
    ev("ev_fl01_released", ids.releasedDeployment, "released", t("14:30"), "manual", "Farai Ncube"),
    ev("ev_ex02_released", ids.southDeployment, "released", t("06:45"), "manual", "Blessing Zulu"),
    ev("ev_ex02_departed_gps", ids.southDeployment, "departed", t("07:05"), "gps", null, { geofence: "Base camp exit" }),
    ev("ev_ex02_start", ids.southDeployment, "work_started", t("07:40"), "manual", "Blessing Zulu"),
    ev("ev_ex02_fuel", ids.southDeployment, "fuel_added", t("11:00"), "manual", "Blessing Zulu",
      { litres: 40, note: "From bowser, issue slip pending" }),
  ];

  const pauses = [
    {
      id: "pse_ex01_1", deployment_id: ids.exampleDeployment, reason: "Hydraulic hose check",
      engine_running: false, started_at: t("10:30"), ended_at: t("10:45"),
    },
  ];

  /* ------------------------------------ cameras ------------------------------------------- */

  const cameras: Camera[] = [
    { id: ids.cameraGate, name: "Base gate camera", purpose: "base_exit", assigned_equipment_code: null, health: "ok", last_frame_at: addSeconds(now.toISOString(), -4), simulated: true },
    { id: ids.cameraEx01, name: "EX 01 scoop camera", purpose: "scoop_count", assigned_equipment_code: "EX 01", health: "ok", last_frame_at: addSeconds(now.toISOString(), -6), simulated: true },
    { id: ids.cameraEx02, name: "EX 02 scoop camera", purpose: "scoop_count", assigned_equipment_code: "EX 02", health: "stale", last_frame_at: t("11:20"), simulated: true },
    { id: "cam_stockpile", name: "Stockpile exit camera", purpose: "base_exit", assigned_equipment_code: null, health: "offline", last_frame_at: y("17:42"), simulated: true },
  ];

  const observations: MockObservation[] = [
    { id: "obs_ex01_departure", camera_id: ids.cameraGate, kind: "departure", observed_at: t("07:18"), equipment_code: "EX 01", confidence: 0.94, status: "accepted", cycle_duration_s: null, late: false, simulated: true, deployment_id: ids.exampleDeployment },
    { id: "obs_ex01_return", camera_id: ids.cameraGate, kind: "return", observed_at: t("14:05"), equipment_code: "EX 01", confidence: 0.91, status: "accepted", cycle_duration_s: null, late: false, simulated: true, deployment_id: ids.exampleDeployment },
    { id: "obs_gate_tt03", camera_id: ids.cameraGate, kind: "departure", observed_at: t("07:06"), equipment_code: null, confidence: 0.58, status: "needs_review", cycle_duration_s: null, late: true, simulated: true, deployment_id: null },
  ];

  // EX 01: exactly 230 accepted scoop cycles between work start (08:15) and finish (13:15),
  // none inside the 10:30–10:45 pause → camera estimate 230 × 2.4 t = 552 t.
  const rnd = lcg(20261126);
  let cursor = t("08:15", 30);
  for (let i = 0; i < 230; i += 1) {
    const duration = 56 + Math.floor(rnd() * 30);
    cursor = addSeconds(cursor, duration);
    if (cursor >= t("10:30") && cursor < t("10:45")) cursor = addSeconds(t("10:45"), duration);
    observations.push({
      id: `obs_ex01_c${String(i + 1).padStart(3, "0")}`, camera_id: ids.cameraEx01, kind: "scoop_cycle",
      observed_at: cursor, equipment_code: "EX 01", confidence: Math.round((0.82 + rnd() * 0.16) * 100) / 100,
      status: "accepted", cycle_duration_s: duration, late: false, simulated: true, deployment_id: ids.exampleDeployment,
    });
  }
  // Doubtful and rejected detections stay out of the estimate.
  for (let i = 0; i < 9; i += 1) {
    const reject = i >= 5;
    observations.push({
      id: `obs_ex01_q${i + 1}`, camera_id: ids.cameraEx01, kind: i % 3 === 0 ? "unknown_motion" : "scoop_cycle",
      observed_at: t(`${String(9 + (i % 4)).padStart(2, "0")}:${i < 4 ? "07" : "41"}`, i),
      equipment_code: i % 3 === 0 ? null : "EX 01", confidence: Math.round((0.35 + rnd() * 0.3) * 100) / 100,
      status: reject ? "rejected" : "needs_review", cycle_duration_s: i % 3 === 0 ? null : 40 + i * 5,
      late: false, simulated: true, deployment_id: ids.exampleDeployment,
    });
  }
  // EX 02: cycles until its camera went stale at 11:20.
  cursor = t("07:40", 45);
  let n = 0;
  while (cursor < t("11:20")) {
    const duration = 63 + Math.floor(rnd() * 34);
    cursor = addSeconds(cursor, duration);
    if (cursor >= t("11:20")) break;
    n += 1;
    observations.push({
      id: `obs_ex02_c${String(n).padStart(3, "0")}`, camera_id: ids.cameraEx02, kind: "scoop_cycle",
      observed_at: cursor, equipment_code: "EX 02", confidence: Math.round((0.8 + rnd() * 0.18) * 100) / 100,
      status: "accepted", cycle_duration_s: duration, late: false, simulated: true, deployment_id: ids.southDeployment,
    });
  }

  /* ---------------------------------- people & time --------------------------------------- */

  const near = (dLatM: number, dLonM: number) => ({
    lat: Math.round((BASE_CAMP.lat + dLatM / 110_574) * 1e6) / 1e6,
    lon: Math.round((BASE_CAMP.lon + dLonM / 106_400) * 1e6) / 1e6,
  });
  const clock_ = (id: string, employeeId: string, at: string, pos: { lat: number; lon: number }, accuracy: number, inside = true): ClockEvent => ({
    id, employee_id: employeeId, kind: "in", occurred_at: at, recorded_at: addSeconds(at, 3), ...pos,
    accuracy_m: accuracy, inside_site: inside, method: "app", recorded_by_name: null,
  });
  // ADD-40: from today the Site manager clocks the crew in (no location; Manual · by Farai Ncube).
  const byManager = (id: string, employeeId: string, at: string, by = "Farai Ncube", recordedAfterS = 40): ClockEvent => ({
    id, employee_id: employeeId, kind: "in", occurred_at: at, recorded_at: addSeconds(at, recordedAfterS),
    lat: null, lon: null, accuracy_m: null, inside_site: null, method: "supervisor", recorded_by_name: by,
  });
  const clockEvents: ClockEvent[] = [
    byManager("clk_tinashe", ids.employee, t("06:40")),
    byManager("clk_tafadzwa", "usr_tafadzwa", t("06:45")),
    byManager("clk_kuda", "usr_kuda", t("06:42")),
    byManager("clk_precious", "usr_precious", t("07:35"), "Farai Ncube", 240),
    byManager("clk_tapiwa", "usr_tapiwa", t("06:30"), "Blessing Zulu"),
    byManager("clk_nomsa", "usr_nomsa", t("06:33"), "Blessing Zulu"),
    // Yesterday, before ADD-40: Tinashe clocked himself in and out on his phone.
    { ...clock_("clk_tinashe_y", ids.employee, y("06:38"), near(35, -20), 9) },
    { ...clock_("clk_tinashe_y_out", ids.employee, y("15:10"), near(30, -22), 10), kind: "out" },
  ];

  const att = (employeeId: string, status: AttendanceRow["status"], by: string, at: string, reason: string | null = null): AttendanceRow => ({
    employee_id: employeeId, shift_id: shiftId, status, reason, marked_by_name: by, marked_at: at,
  });
  const attendance: AttendanceRow[] = [
    att(ids.employee, "present", "Farai Ncube", t("06:50")),
    att("usr_tafadzwa", "present", "Farai Ncube", t("06:50")),
    att("usr_kuda", "present", "Farai Ncube", t("06:51")),
    // Rumbidzai Nyathi is not clocked in or marked yet: the Site manager still has to clock her in.
    att("usr_takudzwa", "present", "Farai Ncube", t("06:52")),
    att("usr_precious", "late", "Farai Ncube", t("07:40"), "Kombi broke down at the Mazowe bridge"),
    att("usr_munya", "absent", "Farai Ncube", t("06:55"), "Sick — clinic note to follow"),
    att("usr_tapiwa", "present", "Blessing Zulu", t("06:40")),
    att("usr_nomsa", "present", "Blessing Zulu", t("06:41")),
  ];

  /* ------------------------------------ geofences ----------------------------------------- */

  const geofences: Geofence[] = [
    { id: "gf_base_camp", name: "Base camp", kind: "base_camp", geojson: rect(PLACES.baseCamp, 0.25, 0.25) },
    { id: "gf_fuel_bay", name: "Fuel bay", kind: "fuel_bay", geojson: rect(PLACES.fuelBay, 0.04, 0.04) },
    { id: "gf_north_pit", name: "North pit (block B)", kind: "work_area", geojson: rect(PLACES.northPit, 0.4, 0.5) },
    { id: "gf_south_pit", name: "South pit", kind: "work_area", geojson: rect(PLACES.southPit, 0.35, 0.45) },
    { id: "gf_wash_plant", name: "Wash plant", kind: "wash_plant", geojson: rect(PLACES.washPlant, 0.15, 0.15) },
    { id: "gf_stockpile", name: "ROM stockpile", kind: "stockpile", geojson: rect(PLACES.stockpile, 0.1, 0.12) },
    { id: "gf_river_buffer", name: "Riverbank buffer (no-go)", kind: "no_go", geojson: rect({ lat: -17.111, lon: 31.075 }, 0.05, 1.6) },
  ];

  /* -------------------------------------- fuel -------------------------------------------- */

  const mv = (
    id: string, kind: FuelMovement["kind"], litres: number, at: string, code: string | null,
    deploymentId: string | null, evidence: string | null = null, tankId: string = ids.mainTank,
  ): FuelMovement => ({
    id, tank_id: tankId, kind, litres, equipment_code: code, deployment_id: deploymentId, occurred_at: at,
    recorded_by_name: "Chipo Sibanda", evidence,
  });
  const fuelMovements: FuelMovement[] = [
    mv("fm_delivery", "delivery", 6000, harareTime(addDays(today, -3), "10:00"), null, null, "Delivery note DN-88213"),
    mv("fm_count_adj", "count_adjustment", -35, y("18:00"), null, null, "Dip count 7 965 L vs book 8 000 L"),
    mv("fm_ex01", "issue", 100, t("06:20"), "EX 01", ids.exampleDeployment, "Issue slip 1041"),
    // ADD-58 (CQ-71): every issue stays within the machine's plan for the day (see dailyPlans).
    mv("fm_tt01", "issue", 30, t("06:25"), "TT 01", ids.exampleDeployment, "Issue slip 1042"),
    mv("fm_tt02", "issue", 30, t("06:28"), "TT 02", ids.exampleDeployment, "Issue slip 1043"),
    mv("fm_fl01_am", "issue", 40, t("06:30"), "FL 01", ids.exampleDeployment, "Issue slip 1044"),
    mv("fm_ex02", "issue", 70, t("06:35"), "EX 02", ids.southDeployment, "Issue slip 1045"),
    mv("fm_tt03", "issue", 30, t("06:38"), "TT 03", ids.southDeployment, "Issue slip 1046"),
    // EX 02's low-fuel top-up, approved by the System within its plan (110 L).
    mv("fm_ex02_topup", "issue", 40, t("10:40"), "EX 02", ids.southDeployment, "Issue slip 1047 (approved top-up)"),
  ];
  // The closed days' issues (history.ts), each within that day's plan (ADD-58).
  const issueTimes = ["06:20", "06:25", "06:28", "06:30", "06:35", "06:38", "07:00", "07:05"];
  for (const d of HISTORY_DAYS) {
    Object.entries(historyIssuedLitres(d)).forEach(([code, litres], i) => {
      const slug = code.replace(" ", "").toLowerCase();
      fuelMovements.push(mv(`fm_h${d}_${slug}`, "issue", litres, harareTime(addDays(today, -d), issueTimes[i] ?? "07:10"), code, null, `Issue slip ${900 + d * 10 + i}`));
    });
  }
  // additions.md §L (CQ-84): the stock in the tank before the week's delivery came in an earlier delivery,
  // so every litre has a supplier price (oldest delivery first).
  const historyIssued = fuelMovements.filter((m) => m.kind === "issue" && m.occurred_at < y("18:00")).reduce((s, m) => s + m.litres, 0);
  fuelMovements.unshift(mv("fm_delivery_open", "delivery", 2000 + historyIssued, harareTime(addDays(today, -10), "09:00"), null, null, "Delivery note DN-87120"));
  // The book balance follows the last dip count (yesterday 18:00): only issues after it reduce it.
  const issuedFromMain = fuelMovements
    .filter((m) => m.tank_id === ids.mainTank && m.kind === "issue" && m.occurred_at > y("18:00"))
    .reduce((sum, m) => sum + m.litres, 0);
  const fuelTanks = [
    { id: ids.mainTank, name: "Main diesel tank", capacity_l: 20000, book_balance_l: 7965 - issuedFromMain, last_count: { litres: 7965, counted_at: y("18:00") } },
    { id: "tank_bowser", name: "Mobile bowser", capacity_l: 2000, book_balance_l: 1450, last_count: null },
  ];

  const fuelReconHistory: FuelReconRow[] = [];
  for (let d = 6; d >= 1; d -= 1) {
    const date = addDays(today, -d);
    fuelReconHistory.push(
      { equipment_code: "EX 01", date, issued_l: 98 + d, field_recorded_l: 0, estimated_l: 101, sensor_l: null, variance_flag: false },
      d === 2
        ? { equipment_code: "EX 02", date, issued_l: 180, field_recorded_l: 0, estimated_l: 128, sensor_l: null, variance_flag: true }
        : { equipment_code: "EX 02", date, issued_l: 125 + (d % 3) * 4, field_recorded_l: 0, estimated_l: 128, sensor_l: null, variance_flag: false },
    );
  }

  /* -------------------------------------- cash -------------------------------------------- */

  const cashEvent = (id: string, kind: string, actor: string, at: string, amount: Money | null = null, note: string | null = null): CashEvent => ({
    id, kind, amount, actor_name: actor, occurred_at: at, note,
  });
  const receipt = (id: string, amount: string, status: Receipt["status"], verifiedBy: string | null): Receipt => ({
    id, amount: usd(amount), file_url: receiptImage(`$${amount} — ${id}`), status, verified_by_name: verifiedBy,
  });
  /* ------------------------- production plan (addons-4.md Phase 4) ------------------------- */

  // ADD-43: the geologist graded both pits this morning; Tatenda entered it.
  const grading = (id: string, area: string, name: string, sand: number, grade: number, label: "high" | "low", at: string): MockOreGrading => ({
    id, date: today, work_area: { id: area, name }, sand_pct: sand, rock_pct: 100 - sand, grade_g_per_t: grade, label,
    geologist_name: "Dr Rudo Chari", note: null, entered_by_name: "Tatenda Moyo", entered_at: at,
  });
  const oreGradings: MockOreGrading[] = [
    grading("og_north", "gf_north_pit", "North pit (block B)", 62, 0.08, "high", t("06:10")),
    grading("og_south", "gf_south_pit", "South pit", 38, 0.04, "low", t("06:12")),
  ];
  // ADD-44, ADD-51: the day's plan, made the evening before. 440 L for 900 t = about 2 t/L.
  const fuelLine = (equipment_id: string, fuel_l: number, oil_l: number, grease_kg: number) => ({ equipment_id, fuel_l, oil_l, grease_kg });
  const dailyPlans: MockDailyPlan[] = [
    {
      date: today, note: "North pit high grade first; South pit stripping", set_by_name: "Tatenda Moyo", set_at: y("17:30"),
      fuel_lines: [
        fuelLine(ids.ex01, 110, 2, 1.5), fuelLine(ids.ex02, 110, 2, 1.5), fuelLine(ids.fl01, 50, 1, 1),
        fuelLine(ids.tt01, 30, 0.5, 0.5), fuelLine(ids.tt02, 30, 0.5, 0.5), fuelLine(ids.tt03, 30, 0.5, 0.5),
        fuelLine(ids.wp01, 60, 1, 2), fuelLine(ids.gen01, 20, 0.5, 0),
      ],
      area_lines: [{ work_area_id: "gf_north_pit", planned_t: 600 }, { work_area_id: "gf_south_pit", planned_t: 300 }],
    },
  ];
  // The closed days' plans (history.ts): the Executive trends show planned against issued fuel.
  for (const d of HISTORY_DAYS) {
    const litres = historyPlanLitres(d);
    const id = (code: string) => equipment.find((e) => e.code === code)?.id ?? code;
    dailyPlans.push({
      date: addDays(today, -d), note: null, set_by_name: "Tatenda Moyo", set_at: harareTime(addDays(today, -d - 1), "17:30"),
      fuel_lines: Object.entries(litres).map(([code, l]) => fuelLine(id(code), l, code.startsWith("EX") ? 2 : 0.5, code.startsWith("EX") ? 1.5 : 0.5)),
      area_lines: [{ work_area_id: "gf_north_pit", planned_t: 600 }, { work_area_id: "gf_south_pit", planned_t: 300 }],
    });
  }
  dailyPlans.sort((a, b) => a.date.localeCompare(b.date));
  // ADD-48: EX 01's tasks for the day.
  const taskPlans: Record<string, MockTaskPlan> = {
    [ids.exampleDeployment]: {
      set_by_name: "Farai Ncube", set_at: t("07:05"),
      tasks: [
        { id: "tk_ex01_1", kind: "scraping", other_text: null, from_at: t("08:15"), to_at: t("09:00") },
        { id: "tk_ex01_2", kind: "loading_tippers", other_text: null, from_at: t("09:00"), to_at: t("12:30") },
        { id: "tk_ex01_3", kind: "stockpiling", other_text: null, from_at: t("12:30"), to_at: t("13:15") },
      ],
    },
  };

  /* ------------------------------ weekly budget (ADD-38, ADD-39) ------------------------------ */

  // The week around the seed day, planned by Tatenda; the Boss approved fuel, food and parts,
  // has PPE still to decide and turned transport down.
  const weekStart = addDays(today, -3);
  const weekEnd = addDays(today, 3);
  const week = periodLabel(weekStart, weekEnd);
  const planned = harareTime(weekStart, "07:30");
  const decided = harareTime(weekStart, "09:00");
  const line = (id: string, category: BudgetCategory, amount: string, state: MockBudgetLine["state"], note: string | null = null): MockBudgetLine => ({
    id, category, amount: usd(amount), state, proposed_by_name: "Tatenda Moyo", proposed_by_id: ids.pm, proposed_at: planned,
    decided_by_name: state === "pending" ? null : "Simba Mutasa", decided_at: state === "pending" ? null : decided, decision_note: note,
  });
  const budgetPlans: MockBudgetPlan[] = [
    {
      id: "bp_week", starts_on: weekStart, ends_on: weekEnd, currency: "USD", note: "Agreed at the start-of-week meeting",
      created_by_name: "Tatenda Moyo", created_by_id: ids.pm, created_at: planned,
      lines: [
        line("bl_fuel", "fuel", "2000.00", "approved"),
        line("bl_food", "food", "300.00", "approved"),
        line("bl_parts", "parts", "400.00", "approved"),
        line("bl_ppe", "ppe", "150.00", "pending"),
        line("bl_transport", "transport", "100.00", "rejected", "Use the site truck for collections"),
        // additions.md §L: salaries are paid by pay runs from this line.
        line("bl_salaries", "salaries", "500.00", "approved"),
      ],
    },
  ];
  const budgetLimits: Partial<Record<BudgetCategory, { line: string; amount: string }>> = {
    fuel: { line: "bl_fuel", amount: "2000.00" }, food: { line: "bl_food", amount: "300.00" }, parts: { line: "bl_parts", amount: "400.00" },
  };
  /** The budget check made when a seeded request was made (spent = approved before it). */
  const check = (category: BudgetCategory, amount: string, spentBefore: string): CashBudgetCheck => {
    const limit = budgetLimits[category];
    if (!limit) {
      return { category, plan_id: "bp_week", line_id: null, starts_on: weekStart, ends_on: weekEnd, budget: null, spent: usd("0.00"), remaining: null, within: false, overrun: usd(amount) };
    }
    const remaining = Number(limit.amount) - Number(spentBefore);
    const within = Number(amount) <= remaining;
    return {
      category, plan_id: "bp_week", line_id: limit.line, starts_on: weekStart, ends_on: weekEnd, budget: usd(limit.amount), spent: usd(spentBefore),
      remaining: usd(remaining.toFixed(2)), within, overrun: within ? null : usd((Number(amount) - Math.max(remaining, 0)).toFixed(2)),
    };
  };
  const system = (id: string, category: BudgetCategory, at: string, amount: Money) =>
    cashEvent(id, "approved", "System", addSeconds(at, 1), amount, `Within budget (${CATEGORY_NAMES[category]}, ${week})`);

  const cashRequests: CashRequest[] = [
    {
      // The client's example: $200 requested/approved/released, $180 receipt verified, $20 returned.
      id: ids.exampleCashRequest, section_id: ids.sectionNorth, requested_by_name: "Farai Ncube",
      purpose: "Hydraulic hose and fittings for EX 01", amount: usd("200.00"), state: "accounted",
      released: usd("200.00"), verified: usd("180.00"), returned: usd("20.00"), unexplained: usd("0.00"),
      events: [
        cashEvent("ce_1", "requested", "Farai Ncube", t("06:30"), usd("200.00")),
        system("ce_2", "parts", t("06:30"), usd("200.00")),
        cashEvent("ce_3", "released", "Nyasha Gumbo", t("07:05"), usd("200.00")),
        cashEvent("ce_4", "receipt_submitted", "Farai Ncube", t("08:40"), usd("180.00"), "Bindura Hydraulics invoice 5531"),
        cashEvent("ce_5", "receipt_verified", "Nyasha Gumbo", t("09:10"), usd("180.00")),
        cashEvent("ce_6", "balance_returned", "Nyasha Gumbo", t("09:20"), usd("20.00"), "Change returned in cash"),
      ],
      receipts: [receipt("rc_ex01_hose", "180.00", "verified", "Nyasha Gumbo")],
      category: "parts", budget_check: check("parts", "200.00", "190.00"),
    },
    {
      id: "cr_south_welding", section_id: ids.sectionSouth, requested_by_name: "Blessing Zulu",
      purpose: "Welding rods and grinding discs", amount: usd("150.00"), state: "partially_accounted",
      released: usd("150.00"), verified: usd("90.00"), returned: usd("0.00"), unexplained: usd("60.00"),
      events: [
        cashEvent("ce_7", "requested", "Blessing Zulu", y("07:10"), usd("150.00")),
        system("ce_8", "parts", y("07:10"), usd("150.00")),
        cashEvent("ce_9", "released", "Nyasha Gumbo", y("08:00"), usd("150.00")),
        cashEvent("ce_10", "receipt_submitted", "Blessing Zulu", y("13:00"), usd("90.00")),
        cashEvent("ce_11", "receipt_verified", "Nyasha Gumbo", y("16:00"), usd("90.00")),
      ],
      receipts: [receipt("rc_south_rods", "90.00", "verified", "Nyasha Gumbo")],
      category: "parts", budget_check: check("parts", "150.00", "0.00"),
    },
    {
      id: "cr_north_water", section_id: ids.sectionNorth, requested_by_name: "Farai Ncube",
      purpose: "Drinking water and ice for the crew", amount: usd("45.00"), state: "requested",
      released: usd("0.00"), verified: usd("0.00"), returned: usd("0.00"), unexplained: usd("0.00"),
      events: [cashEvent("ce_12", "requested", "Farai Ncube", t("10:00"), usd("45.00"))],
      receipts: [],
      // No "Other" line in the week's plan: it waits for the Boss.
      category: "other", budget_check: check("other", "45.00", "0.00"),
    },
    {
      id: "cr_north_busfare", section_id: ids.sectionNorth, requested_by_name: "Tinashe Dube",
      purpose: "Bus fare to collect a filter from Bindura", amount: usd("25.00"), state: "approved",
      released: usd("0.00"), verified: usd("0.00"), returned: usd("0.00"), unexplained: usd("0.00"),
      events: [
        cashEvent("ce_13", "requested", "Tinashe Dube", t("09:40"), usd("25.00")),
        cashEvent("ce_14", "approved", "Simba Mutasa", t("10:15"), usd("25.00"), "Approved outside the budget"),
      ],
      receipts: [],
      // Transport was turned down in the plan, so the Boss approved it himself.
      category: "transport", budget_check: check("transport", "25.00", "0.00"),
    },
    {
      // Released to the demo employee yesterday: he still has to hand in the receipt (Receipts page).
      id: "cr_north_grease", section_id: ids.sectionNorth, requested_by_name: "Tinashe Dube",
      purpose: "Grease and rags for EX 01", amount: usd("40.00"), state: "released",
      released: usd("40.00"), verified: usd("0.00"), returned: usd("0.00"), unexplained: usd("40.00"),
      events: [
        cashEvent("ce_g1", "requested", "Tinashe Dube", y("14:10"), usd("40.00")),
        system("ce_g2", "parts", y("14:10"), usd("40.00")),
        cashEvent("ce_g3", "released", "Nyasha Gumbo", y("15:05"), usd("40.00")),
      ],
      receipts: [],
      category: "parts", budget_check: check("parts", "40.00", "150.00"),
    },
    {
      id: "cr_south_airtime", section_id: ids.sectionSouth, requested_by_name: "Blessing Zulu",
      purpose: "Phone airtime", amount: usd("30.00"), state: "rejected",
      released: usd("0.00"), verified: usd("0.00"), returned: usd("0.00"), unexplained: usd("0.00"),
      events: [
        cashEvent("ce_15", "requested", "Blessing Zulu", y("09:00"), usd("30.00")),
        cashEvent("ce_16", "rejected", "Simba Mutasa", y("09:30"), null, "Use the site phone allowance"),
      ],
      receipts: [],
      category: "other", budget_check: check("other", "30.00", "0.00"),
    },
    {
      // The client's example: fuel cash over the week's $2,000 fuel budget waits for the Boss.
      id: "cr_north_diesel", section_id: ids.sectionNorth, requested_by_name: "Tatenda Moyo",
      purpose: "Diesel from the Bindura depot (store tank low)", amount: usd("2500.00"), state: "requested",
      released: usd("0.00"), verified: usd("0.00"), returned: usd("0.00"), unexplained: usd("0.00"),
      events: [cashEvent("ce_d1", "requested", "Tatenda Moyo", t("11:00"), usd("2500.00"))],
      receipts: [],
      category: "fuel", budget_check: check("fuel", "2500.00", "0.00"),
    },
  ];
  const cashRequesters: Record<string, string> = {
    [ids.exampleCashRequest]: ids.supervisor,
    cr_south_welding: ids.supervisorSouth,
    cr_north_water: ids.supervisor,
    cr_north_busfare: ids.employee,
    cr_north_grease: ids.employee,
    cr_south_airtime: ids.supervisorSouth,
    cr_north_diesel: ids.pm,
  };

  /* ----------------------------------- production ----------------------------------------- */

  const HG1 = { id: "pile_hg1", name: "HG-1 North high grade" };
  const mr = (
    id: string, stage: MaterialRecord["stage"], quantity: number, unit: MaterialRecord["unit"], method: string,
    at: string, by: string, period: string, linked: string | null, from: string | null, to: string | null,
    run: string | null = null,
  ): MaterialRecord => ({
    id, stage, quantity, unit, method, from_section: from, to_section: to, linked_from_id: linked,
    confirmed_by_name: by, occurred_at: at, reporting_period: period,
    // ADD-45: stockpiled onto HG-1, fed to the wash plant from HG-1.
    pile: stage === "stockpiled" || stage === "plant_fed" ? HG1 : null, wash_run_id: run,
  });
  // INV-16: each stage is its own record; the camera never counts gold.
  const historyRecords: MaterialRecord[] = Object.entries(HISTORY_OUTPUT).flatMap(([days, [exc, stock, fed, proc, gold]]) => {
    const date = addDays(today, -Number(days));
    const at = (hhmm: string) => harareTime(date, hhmm);
    const id = (stage: string) => `mr_h${days}_${stage}`;
    return [
      mr(id("exc"), "excavated", exc, "t", "Weighbridge tickets", at("13:30"), "Farai Ncube", date, null, "North pit", null),
      mr(id("del"), "stockpiled", stock, "t", "Weighbridge tickets", at("14:00"), "Farai Ncube", date, id("exc"), "North pit", "HG-1"),
      mr(id("fed"), "plant_fed", fed, "t", "Plant feed log", at("15:30"), "Tatenda Moyo", date, id("del"), null, "Wash plant"),
      mr(id("proc"), "processed", proc, "t", "Plant throughput meter", at("17:30"), "Tatenda Moyo", date, id("fed"), null, "Wash plant"),
      mr(id("gold"), "gold_recovered", gold, "g", "Smelt house scale (sealed)", at("18:30"), "Tatenda Moyo", date, id("proc"), null, null),
    ];
  });
  const materialRecords: MaterialRecord[] = [
    ...historyRecords,
    mr("mr_y_exc", "excavated", 480, "t", "Weighbridge tickets", y("13:30"), "Farai Ncube", yesterday, null, "North pit", null),
    mr("mr_y_del", "stockpiled", 470, "t", "Weighbridge tickets", y("14:00"), "Farai Ncube", yesterday, "mr_y_exc", "North pit", "HG-1"),
    mr("mr_y_fed", "plant_fed", 470, "t", "Plant feed log", y("15:30"), "Tatenda Moyo", yesterday, "mr_y_del", null, "Wash plant", "wr_y"),
    mr("mr_y_proc", "processed", 455, "t", "Plant throughput meter", y("17:30"), "Tatenda Moyo", yesterday, "mr_y_fed", null, "Wash plant"),
    mr("mr_y_gold", "gold_recovered", 31, "g", "Smelt house scale (sealed)", y("18:30"), "Tatenda Moyo", yesterday, "mr_y_proc", null, null, "wr_y"),
    mr("mr_exc", "excavated", 520, "t", "Weighbridge tickets (TT 01, TT 02)", t("13:20"), "Farai Ncube", today, null, "North pit", null),
    mr("mr_del", "stockpiled", 520, "t", "Weighbridge tickets (TT 01, TT 02)", t("13:40"), "Farai Ncube", today, "mr_exc", "North pit", "HG-1"),
    mr("mr_fed", "plant_fed", 520, "t", "Plant feed log", t("15:00"), "Tatenda Moyo", today, "mr_del", null, "Wash plant", "wr_today"),
    mr("mr_proc", "processed", 500, "t", "Plant throughput meter", t("17:00"), "Tatenda Moyo", today, "mr_fed", null, "Wash plant"),
    mr("mr_gold", "gold_recovered", 36, "g", "Smelt house scale (sealed)", t("18:00"), "Tatenda Moyo", today, "mr_proc", null, null, "wr_today"),
  ];

  /* --------------------------- stockpiles and the gate (Phase 5) ---------------------------- */

  const pileCreated = harareTime(addDays(today, -10), "08:00");
  const stockpiles: Stockpile[] = [
    { ...HG1, grade: "high", active: true, created_by_name: "Tatenda Moyo", created_at: pileCreated },
    { id: "pile_lg1", name: "LG-1 South low grade", grade: "low", active: true, created_by_name: "Tatenda Moyo", created_at: pileCreated },
  ];
  // ADD-49: Kudzai's taps at the gate. HG-1 gets 26 trips today (one mistaken tap undone), LG-1 10.
  const tripCounts: MockTripCount[] = [];
  const tap = (n: string, pile: string, at: string, kind: "trip" | "undo" = "trip", reverses: string | null = null) =>
    tripCounts.push({
      id: `trip_${n}`, client_id: `seed-${n}`, pile_id: pile, kind, reverses_id: reverses, tapped_at: at,
      recorded_at: addSeconds(at, 2), counted_by_name: "Kudzai Nhamo", counted_by_id: "usr_kudzai",
    });
  for (let i = 0; i < 26; i += 1) tap(`hg_${i}`, "pile_hg1", addMinutes(t("08:20"), i * 11));
  tap("hg_mistake", "pile_hg1", addSeconds(addMinutes(t("08:20"), 22), 40));
  tap("hg_mistake_undo", "pile_hg1", addSeconds(addMinutes(t("08:20"), 23), 5), "undo", "trip_hg_mistake");
  for (let i = 0; i < 10; i += 1) tap(`lg_${i}`, "pile_lg1", addMinutes(t("09:00"), i * 18));
  for (let i = 0; i < 24; i += 1) tap(`y_hg_${i}`, "pile_hg1", addMinutes(y("08:30"), i * 12));
  // ADD-47: the wash plant's days.
  const washPlantRuns: WashPlantRun[] = [
    { id: "wr_y", date: yesterday, source_pile: { ...HG1, grade: "high" }, tonnes_fed: 470, hours_run: 8.5, gold_g: 31, missing_reason: null, note: null, recorded_by_name: "Tatenda Moyo", recorded_at: y("18:35") },
    { id: "wr_today", date: today, source_pile: { ...HG1, grade: "high" }, tonnes_fed: 520, hours_run: 9.5, gold_g: 36, missing_reason: null, note: "Trommel screen changed at 11:00", recorded_by_name: "Tatenda Moyo", recorded_at: t("18:05") },
  ];

  // additions.md Phase 4 (CQ-74): the plant's figures start from our defaults (§F), not yet
  // confirmed; loading capacity and stoppages are not configured. Today's day shift has a target.
  const washPlantSettings = { throughput_tph: 50, loading_capacity_tph: null, planned_stoppage_h: null, recovery_pct: 85, version: 1, updated_by_name: null, updated_at: null };
  const washPlantTargets: MockWashPlantTarget[] = [
    {
      shift_id: shiftIdFor(today), date: today, pile: { ...HG1, grade: "high" }, planned_feed_t: 520, planned_processed_t: 500,
      note: "HG-1 holds ore from before the gate count started", limiting_factor: "stockpile", max_processable_t: 0,
      set_by_name: "Tatenda Moyo", set_at: y("17:40"),
    },
  ];
  // ADD-70: yesterday's run was recovered, cleaned and handed over; today's is planned.
  const cleanProduction: MockCleanProduction[] = [
    {
      id: "cp_y", planned_date: yesterday, planned_start_at: y("18:40"), people: [{ id: "usr_tatenda", name: "Tatenda Moyo" }, { id: "usr_farai", name: "Farai Ncube" }],
      run_ids: ["wr_y"], source_material: "Sluice concentrate from HG-1", started_at: y("18:45"), finished_at: y("20:10"), interruptions: null,
      weighings: [
        { id: "cw_y_conc", kind: "concentrate", quantity: 3.8, unit: "kg", method: "Platform scale", place: "Gold room", evidence: null, weighed_by_name: "Tatenda Moyo", weighed_by_id: "usr_tatenda", weighed_at: y("19:20"), verified_by_name: "Farai Ncube", verified_at: y("19:25") },
        { id: "cw_y_gold", kind: "gold_recovered", quantity: 31, unit: "g", method: "Smelt house scale (sealed)", place: "Gold room", evidence: "Scale slip GR-0412", weighed_by_name: "Tatenda Moyo", weighed_by_id: "usr_tatenda", weighed_at: y("19:50"), verified_by_name: "Farai Ncube", verified_at: y("19:55") },
        { id: "cw_y_clean", kind: "cleaned_gold", quantity: 30.2, unit: "g", method: "Smelt house scale (sealed)", place: "Gold room", evidence: "Scale slip GR-0413", weighed_by_name: "Farai Ncube", weighed_by_id: "usr_farai", weighed_at: y("20:05"), verified_by_name: "Tatenda Moyo", verified_at: y("20:08") },
      ],
      handover: { released_by_name: "Tatenda Moyo", received_by: { id: "usr_farai", name: "Farai Ncube" }, handed_at: y("20:30"), destination: "Gold room safe" },
      explanation: null, planned_by_name: "Tatenda Moyo", created_at: y("17:45"),
    },
    {
      id: "cp_today", planned_date: today, planned_start_at: t("18:30"), people: [{ id: "usr_tatenda", name: "Tatenda Moyo" }, { id: "usr_farai", name: "Farai Ncube" }],
      run_ids: ["wr_today"], source_material: "Sluice concentrate from HG-1", started_at: null, finished_at: null, interruptions: null,
      weighings: [], handover: null, explanation: null, planned_by_name: "Tatenda Moyo", created_at: t("06:30"),
    },
  ];

  // additions.md Phase 6 (CQ-76): FL 01 is hired by the hour (ADD-78). Two days of time; the older one
  // is verified and invoiced, part paid; yesterday's waits for a second person to verify it.
  const hireAgreements: HireAgreement[] = [
    {
      id: "hire_fl01", equipment: { id: ids.fl01, code: "FL 01" }, supplier: "Chitungwiza Plant Hire", reference: "CPH-HA-2026-031",
      document: "Signed agreement, site office file H-03", starts_on: addDays(today, -10), ends_on: null, rate: { amount: "45.00", currency: "USD" },
      rate_basis: "hourly", rate_basis_note: null, minimum_hours_per_day: 6, standby_rule: "part_rate", standby_pct: 50, breakdown_rule: "not_charged",
      overtime_rule: "Hours after 18:00 at 1.5 × the rate, claimed by the owner on the invoice", fuel_by: "site", maintenance_by: "owner",
      opening_meter_h: 4120, closing_meter_h: null, status: "active", created_by_name: "Tatenda Moyo", created_at: harareTime(addDays(today, -10), "08:00"),
    },
  ];
  const twoDaysAgo = addDays(today, -2);
  const hireEntries: MockHireEntry[] = [
    {
      id: "hte_fl01_d2", agreement_id: "hire_fl01", date: twoDaysAgo, meter_start_h: 4172, meter_end_h: 4181, working_h: 7, standby_h: 2, breakdown_h: 0, note: null,
      recorded_by_name: "Farai Ncube", recorded_by_id: "usr_farai", recorded_at: harareTime(twoDaysAgo, "18:10"),
      verified_by_name: "Tatenda Moyo", verified_at: harareTime(twoDaysAgo, "18:40"),
    },
    {
      id: "hte_fl01_y", agreement_id: "hire_fl01", date: yesterday, meter_start_h: 4181, meter_end_h: 4188, working_h: 3, standby_h: 0, breakdown_h: 4,
      note: "Hydraulic hose burst at 10:00; owner's mechanic fixed it by 14:00", recorded_by_name: "Farai Ncube", recorded_by_id: "usr_farai",
      recorded_at: y("18:15"), verified_by_name: null, verified_at: null,
    },
  ];
  const hireMoney: MockHireMoney[] = [
    { id: "hinv_fl01_1", agreement_id: "hire_fl01", kind: "invoice", reference: "CPH-INV-0412", date: yesterday, amount: { amount: "360.00", currency: "USD" }, recorded_by_name: "Tatenda Moyo", recorded_at: y("12:00") },
    { id: "hpay_fl01_1", agreement_id: "hire_fl01", kind: "payment", reference: "Bank transfer CBZ-778812", date: yesterday, amount: { amount: "200.00", currency: "USD" }, recorded_by_name: "Tatenda Moyo", recorded_at: y("15:30") },
  ];

  // additions.md Phase 7 (CQ-77): the kitchen. A count three days ago, a delivery yesterday, yesterday's
  // supper issued and served, today's lunch planned (beef is 1 kg short; cabbage has no price yet).
  const kitchenItems: MockKitchenItem[] = [
    { id: "ki_mealie", name: "Mealie meal", unit: "kg", unit_price: usd("0.95"), active: true },
    { id: "ki_beef", name: "Beef", unit: "kg", unit_price: usd("6.50"), active: true },
    { id: "ki_oil", name: "Cooking oil", unit: "L", unit_price: usd("2.40"), active: true },
    { id: "ki_cabbage", name: "Cabbage", unit: "each", unit_price: null, active: true },
    { id: "ki_tea", name: "Tea leaves", unit: "pack", unit_price: usd("1.20"), active: true },
  ];
  const countDay = addDays(today, -3);
  const km = (id: string, item: string, kind: MockKitchenMovement["kind"], quantity: number, date: string, at: string, note: string | null, plan: string | null = null): MockKitchenMovement => ({
    id, item_id: item, kind, quantity, date, note, meal_plan_id: plan, recorded_by_name: "Tatenda Moyo", recorded_at: at,
  });
  const kitchenMovements: MockKitchenMovement[] = [
    km("km_c_mealie", "ki_mealie", "count", 50, countDay, harareTime(countDay, "07:00"), "Opening count"),
    km("km_c_beef", "ki_beef", "count", 4, countDay, harareTime(countDay, "07:00"), "Opening count"),
    km("km_c_oil", "ki_oil", "count", 10, countDay, harareTime(countDay, "07:00"), "Opening count"),
    km("km_c_cabbage", "ki_cabbage", "count", 0, countDay, harareTime(countDay, "07:00"), "Opening count"),
    km("km_c_tea", "ki_tea", "count", 6, countDay, harareTime(countDay, "07:00"), "Opening count"),
    km("km_r_beef", "ki_beef", "receipt", 10, yesterday, y("10:00"), "Delivery from Mbare market"),
    km("km_r_cabbage", "ki_cabbage", "receipt", 20, yesterday, y("10:00"), "Delivery from Mbare market"),
    km("km_i_mealie", "ki_mealie", "issue", 10, yesterday, y("16:00"), `For supper on ${yesterday}`, "mp_y_supper"),
    km("km_i_beef", "ki_beef", "issue", 5, yesterday, y("16:00"), `For supper on ${yesterday}`, "mp_y_supper"),
    km("km_i_oil", "ki_oil", "issue", 1, yesterday, y("16:00"), `For supper on ${yesterday}`, "mp_y_supper"),
    km("km_i_cabbage", "ki_cabbage", "issue", 6, yesterday, y("16:00"), `For supper on ${yesterday}`, "mp_y_supper"),
  ];
  const stew = [{ item_id: "ki_mealie", quantity: 10 }, { item_id: "ki_beef", quantity: 5 }, { item_id: "ki_oil", quantity: 1 }, { item_id: "ki_cabbage", quantity: 6 }];
  const kitchenMealPlans: MockMealPlan[] = [
    {
      id: "mp_y_supper", date: yesterday, meal: "supper", meal_label: null, visitors: 0, contractors: 0, planned_portions: 18, menu: "Sadza, beef stew and cabbage",
      cook_name: "Mai Chipo (cook)", ingredients: stew, issued_by_name: "Tatenda Moyo", issued_at: y("16:00"),
      // additions.md §L (CQ-85): the kitchen confirmed what the stores issued.
      received_by_name: "Rudo Chikwanha", received_at: y("16:10"), receipt_note: null,
      actuals: { served: 17, leftover_portions: 1, waste_kg: 0.8, reason: "One worker left early", recorded_by_name: "Rudo Chikwanha", recorded_at: y("20:00") },
      planned_by_name: "Tatenda Moyo", created_at: y("09:00"),
    },
    {
      id: "mp_today_lunch", date: today, meal: "lunch", meal_label: null, visitors: 2, contractors: 1, planned_portions: 20, menu: "Sadza, beef stew and cabbage",
      cook_name: "Mai Chipo (cook)", ingredients: [{ item_id: "ki_mealie", quantity: 10 }, { item_id: "ki_beef", quantity: 10 }, { item_id: "ki_oil", quantity: 1 }, { item_id: "ki_cabbage", quantity: 6 }],
      issued_by_name: null, issued_at: null, received_by_name: null, received_at: null, receipt_note: null, actuals: null, planned_by_name: "Tatenda Moyo", created_at: t("06:20"),
    },
  ];

  // additions.md Phase 8 (CQ-78): pay terms for some of the crew (ADD-73); the rest say "Pay terms not set".
  const termsFrom = addDays(today, -30);
  const term = (id: string, employee: { id: string; name: string }, basis: PayTerms["basis"], rate: string, outputUnit: string | null = null): PayTerms => ({
    id, employee, basis, rate: usd(rate), output_unit: outputUnit, effective_from: termsFrom, effective_to: null, set_by_name: "Tatenda Moyo", set_at: harareTime(termsFrom, "09:00"),
  });
  const payTerms: PayTerms[] = [
    term("pt_tinashe", { id: ids.employee, name: "Tinashe Dube" }, "hourly", "2.00"),
    term("pt_tafadzwa", { id: "usr_tafadzwa", name: "Tafadzwa Chirwa" }, "daily", "14.00"),
    term("pt_kuda", { id: "usr_kuda", name: "Kudakwashe Marufu" }, "daily", "12.00"),
    term("pt_takudzwa", { id: "usr_takudzwa", name: "Takudzwa Banda" }, "monthly", "300.00"),
    term("pt_tapiwa", { id: "usr_tapiwa", name: "Tapiwa Mlambo" }, "output", "0.10", "t"),
  ];

  /* ---------------------------------- corrections ----------------------------------------- */

  const corrections: Correction[] = [
    {
      id: ids.pendingCorrection, target_type: "deployment_event", target_id: "ev_ex01_start", target_label: "EX 01 · Work started", field: "occurred_at",
      old_value: t("08:15"), new_value: t("08:05"), reason: "Operator started at 08:05; I entered the time late.",
      requested_by_name: "Farai Ncube", requested_at: t("13:30"), decision: "pending", decided_by_name: null, decision_note: null,
    },
    {
      id: "cor_y_delivered", target_type: "material_record", target_id: "mr_y_del", target_label: "Stockpiled · 470 t", field: "quantity",
      old_value: 470, new_value: 475, reason: "Second weighbridge ticket WB-1182 was missed.",
      requested_by_name: "Farai Ncube", requested_at: y("16:00"), decision: "accepted", decided_by_name: "Tatenda Moyo",
      decision_note: "Matches weighbridge ticket WB-1182.",
    },
    {
      id: "cor_ex02_distance", target_type: "deployment", target_id: ids.southDeployment, target_label: "EX 02 deployment", field: "one_way_distance_km",
      old_value: 3, new_value: 2.5, reason: "New haul road is shorter.",
      requested_by_name: "Blessing Zulu", requested_at: t("09:00"), decision: "rejected", decided_by_name: "Tatenda Moyo",
      decision_note: "GPS track shows 3.1 km one way; keep 3 km.",
    },
  ];
  const correctionRequesters: Record<string, string> = {
    [ids.pendingCorrection]: ids.supervisor,
    cor_y_delivered: ids.supervisor,
    cor_ex02_distance: ids.supervisorSouth,
  };

  /* --------------------------------- notifications ---------------------------------------- */

  const nt = (
    n: number, kind: string, severity: Notification["severity"], title: string, body: string, at: string,
    link: string | null, acked = false,
  ): Notification => ({
    id: `ntf_${String(n).padStart(2, "0")}`, kind, title, body, severity, link, created_at: at,
    acked_at: acked ? addMinutes(at, 12) : null,
  });
  const notifications: Notification[] = [
    nt(1, "camera_stale", "warning", "EX 02 scoop camera is stale", "No frames since 11:20. Scoop counts and delay alerts for EX 02 are paused until the camera is back.", t("11:25"), "/cameras/cam_ex02"),
    nt(2, "fuel_variance", "warning", "Fuel variance on EX 02", "Field refuel of 40 L has no matching issue from the store.", t("11:05"), "/fuel/reconciliation"),
    nt(3, "unexplained_cash", "critical", "$60 unexplained (South pit)", "Welding rods request: $150 released, $90 verified, nothing returned.", t("08:00"), "/cash/cr_south_welding"),
    nt(4, "correction_pending", "info", "Correction waiting for a decision", "Farai Ncube asks to change EX 01 work start from 08:15 to 08:05.", t("13:31"), "/corrections/cor_ex01_start"),
    nt(5, "departure_gap", "info", "EX 01 left 18 min after release", "Released 07:00, camera departure 07:18.", t("07:19"), "/deployments/dep_ex01", true),
    nt(6, "attendance_mismatch", "warning", "Not clocked in yet", "Rumbidzai Nyathi is not clocked in or marked: the shift started at 06:00.", t("06:20"), "/shift/attendance"),
    nt(7, "attendance_mismatch", "info", "Present without clock-in", "Takudzwa Banda is marked present but has no clock-in.", t("06:53"), "/people/attendance"),
    nt(8, "camera_offline", "warning", "Stockpile exit camera offline", "Last frame yesterday 17:42.", y("17:50"), "/cameras/cam_stockpile"),
    nt(9, "tracker_offline", "warning", "TT 03 tracker not reporting", "Last GPS fix 40 minutes ago.", t("12:10"), "/map"),
    nt(10, "cash_approval_needed", "info", "Cash request waiting: $45", "Farai Ncube: drinking water and ice for the crew.", t("10:00"), "/cash/cr_north_water"),
    nt(11, "cash_release_needed", "info", "Approved cash to release: $25", "Tinashe Dube: bus fare to collect a filter.", t("10:15"), "/cash/cr_north_busfare"),
    nt(12, "measurement_recorded", "info", "EX 01 measured 520 t", "Weighbridge tickets (TT 01, TT 02). Expected 576 t, camera estimate 552 t.", t("13:16"), "/deployments/dep_ex01", true),
    nt(13, "deployment_returned", "info", "EX 01 back at base", "Camera return 14:05.", t("14:06"), "/deployments/dep_ex01", true),
    nt(14, "production_recorded", "info", "Gold recovered: 36 g", "From 500 t processed today.", t("18:01"), "/production/funnel"),
    nt(15, "geofence_breach", "critical", "TT 03 entered the riverbank buffer", "No-go zone, 10:42–10:44 (GPS).", t("10:44"), "/map"),
    nt(16, "late_departure", "warning", "EX 02 departure confirmed by GPS only", "Base gate camera saw an unidentified vehicle at 07:06; needs review.", t("07:08"), "/cameras/review", true),
    nt(17, "slow_work", "info", "EX 01 cycles slower than normal (estimate)", "Median 84 s against a normal 60 s between 11:00 and 11:30. From the simulated camera feed.", t("11:31"), "/deployments/dep_ex01", true),
    nt(18, "shift_planned", "info", "Today's shift is planned", "Target 1 100 t across North and South pits.", y("18:45"), "/project-control", true),
    nt(19, "receipt_verified", "info", "Receipt verified: $180", "EX 01 hose; $20 returned. Request fully accounted.", t("09:21"), "/cash/cr_ex01_hose", true),
    nt(20, "backup_ok", "info", "Nightly backup completed", "Database backup finished in 4 min.", t("02:10"), null, true),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));

  /* ------------------------------------ platform ------------------------------------------ */

  const nowIso = now.toISOString();
  const platform = {
    api: { p95_ms: 182, error_rate: 0.004 },
    db: { ok: true, disk_pct: 41 },
    ingest_lag_s: 3,
    last_backup_at: t("02:06"),
    devices: [
      ...equipment.map((e) => ({
        id: `trk_${e.id.slice(3)}`, kind: "gps_tracker", name: `Tracker ${e.code}`,
        last_seen_at: e.code === "TT 03" ? addMinutes(nowIso, -40) : addSeconds(nowIso, -15),
        status: e.code === "TT 03" ? "stale" : "ok",
        // Hardware trackers are on the roadmap: machine positions come from the route simulator.
        simulated: true,
      })),
      { id: "phn_farai", kind: "phone", name: "Farai Ncube (manager phone)", last_seen_at: addMinutes(nowIso, -2), status: "ok", simulated: false },
      { id: "phn_tinashe", kind: "phone", name: "Tinashe Dube (employee phone)", last_seen_at: addMinutes(nowIso, -9), status: "ok", simulated: false },
      ...cameras.map((c) => ({ id: c.id, kind: "camera", name: c.name, last_seen_at: c.last_frame_at ?? null, status: c.health, simulated: c.simulated })),
    ],
  };

  /* ------------------------------- platform admin ---------------------------------------- */

  const tenants = [
    {
      id: ids.tenant, name: "Riverbed Mining (Pvt) Ltd", status: "active" as const,
      sites: [{ id: ids.site, name: "Riverbed" }], user_count: people.length, created_at: harareTime(addDays(today, -60), "09:00"),
    },
    {
      id: "ten_kadoma", name: "Kadoma Alluvial Co-op", status: "trial" as const,
      sites: [{ id: "site_kadoma", name: "Kadoma East" }], user_count: 3, created_at: harareTime(addDays(today, -6), "11:30"),
    },
  ];
  const otherTenantUsers = [
    { id: "usr_kad_owner", name: "Rutendo Chikore", role: "boss" as const, tenant_id: "ten_kadoma", last_sign_in_at: y("16:20") },
    { id: "usr_kad_pm", name: "Garikai Sithole", role: "site_manager" as const, tenant_id: "ten_kadoma", last_sign_in_at: t("06:55") },
    { id: "usr_kad_sup", name: "Ropafadzo Moyo", role: "site_manager" as const, tenant_id: "ten_kadoma", last_sign_in_at: null },
  ];
  const lastSignIn: Record<string, string> = {
    [ids.boss]: t("07:30"), [ids.pm]: t("06:10"), [ids.supervisor]: t("06:05"), [ids.employee]: t("06:38"),
    [ids.storekeeper]: t("06:15"), [ids.cashier]: t("07:00"), [ids.admin]: t("08:00"),
  };
  const flag = (key: string, name: string, description: string, enabled: boolean, tenantId: string | null, at: string): FeatureFlag => ({
    key, name, description, enabled, scope: tenantId ? "tenant" : "global", tenant_id: tenantId, updated_at: at, updated_by_name: "Tendai Mhlanga",
  });
  const flagDay = harareTime(addDays(today, -5), "10:00");
  const featureFlags: FeatureFlag[] = [
    // ADD-40: off — the Site manager clocks workers in and out. On: workers clock in on their phones.
    flag("employee_self_clock", "Self clock-in", "Workers clock themselves in and out on their phones (with location). Off: the Site manager clocks them in.", false, null, flagDay),
    flag("camera_feed_simulated", "Simulated camera feed", "Camera observations come from the simulator until the pilot cameras are installed.", true, null, flagDay),
    flag("gps_route_simulator", "Simulated GPS trackers", "Machine positions come from the route simulator until hardware trackers are fitted.", true, null, flagDay),
    flag("offline_outbox", "Offline outbox", "Problem reports and delay notes queue on the phone when there is no signal.", true, null, flagDay),
    flag("live_map", "Live map", "Live machine positions on the management maps.", true, ids.tenant, flagDay),
    flag("cash_module", "Cash requests", "Cash requests, receipts and returned balances.", true, ids.tenant, flagDay),
    flag("live_map_kadoma", "Live map", "Live machine positions (trial tenant: off until trackers are fitted).", false, "ten_kadoma", harareTime(addDays(today, -6), "11:30")),
    flag("cv_scoop_count_model", "Camera scoop-count model", "Real computer-vision scoop counting. Roadmap.", false, null, flagDay),
    flag("sms_alerts", "SMS alerts", "Alerts by SMS. Roadmap.", false, null, flagDay),
    flag("whatsapp_alerts", "WhatsApp alerts", "Alerts by WhatsApp. Roadmap.", false, null, flagDay),
    flag("push_notifications", "Push notifications", "Phone push notifications. Roadmap.", false, null, flagDay),
  ];

  /* ------------------------- role scope v2 (CONTRACT-PROPOSAL) --------------------------- */

  // Site managers request fuel; within the day's fuel plan the System approves it, beyond it the Boss
  // decides (ADD-58). Blessing's EX 02 top-up explains the
  // 40 L field refuel in the fuel-variance alert: it was received, but no issue was recorded.
  const fuelRequests: MockDb["fuelRequests"] = [
    {
      id: "frq_fl01_topup", section_id: ids.sectionNorth, equipment: { id: ids.fl01, code: "FL 01" },
      deployment_id: ids.releasedDeployment, litres_requested: 60,
      reason: "Top up before the afternoon load-and-haul to the wash plant", low_fuel: false, state: "requested",
      requested_by_name: "Farai Ncube", requested_by_id: ids.supervisor, requested_at: t("13:40"),
      decided_by_name: null, decided_at: null, decision_note: null, received: null,
      // FL 01 has 50 L planned today and was issued 40 L: 60 L more is 50 L beyond, so it waits for
      // the Boss, and FL 01 gets no more fuel until he approves (ADD-58).
      plan_check: { date: today, planned_l: 50, committed_l: 40, remaining_l: 10, within: false, over_l: 50 },
    },
    {
      id: "frq_ex02_low", section_id: ids.sectionSouth, equipment: { id: ids.ex02, code: "EX 02" },
      deployment_id: ids.southDeployment, litres_requested: 40, reason: "Gauge near reserve after the long dig", low_fuel: true,
      state: "received", requested_by_name: "Blessing Zulu", requested_by_id: ids.supervisorSouth, requested_at: t("10:20"),
      decided_by_name: "System", decided_at: t("10:20"), decision_note: "Within the day's fuel plan (EX 02: 110 L planned, 70 L already issued or approved)",
      plan_check: { date: today, planned_l: 110, committed_l: 70, remaining_l: 40, within: true, over_l: null },
      received: {
        litres: 40, received_at: t("10:55"), confirmed_by_name: "Blessing Zulu", lasts_until_at: t("12:55"),
        lasts_assumptions: ["40 L ÷ 20 L/h working (figures op_ex02_v1) = 2 h", "Estimate: check the gauge before relying on it"],
      },
    },
  ];

  const shiftRequests: MockDb["shiftRequests"] = [
    {
      id: "srq_tinashe_gloves", section_id: ids.sectionNorth, shift_id: shiftId, kind: "ppe",
      for_employee: { id: ids.employee, name: "Tinashe Dube" }, note: "Gloves torn on the bucket pins, need a new pair (size L)",
      has_photo: false, state: "open", requested_by_name: "Tinashe Dube", requested_by_id: ids.employee, requested_at: t("06:50"),
      decided_by_name: null, decided_at: null, decision_note: null,
    },
    {
      id: "srq_crew_lunch", section_id: ids.sectionNorth, shift_id: shiftId, kind: "food", for_employee: null,
      note: "Lunch for 7 crew at the North pit (sadza and beef)", has_photo: false, state: "approved",
      requested_by_name: "Farai Ncube", requested_by_id: ids.supervisor, requested_at: t("09:10"),
      decided_by_name: "Tatenda Moyo", decided_at: t("09:25"), decision_note: "Kitchen to deliver at 12:30",
    },
    {
      id: "srq_takudzwa_shovel", section_id: ids.sectionNorth, shift_id: shiftId, kind: "tools",
      for_employee: { id: "usr_takudzwa", name: "Takudzwa Banda" }, note: "Shovel handle broken, needs a replacement",
      has_photo: false, state: "escalated", requested_by_name: "Farai Ncube", requested_by_id: ids.supervisor, requested_at: t("11:40"),
      escalated_by_name: "Farai Ncube", escalated_at: t("11:40"),
      decided_by_name: null, decided_at: null, decision_note: null,
    },
  ];

  const okItems = (keys: readonly string[]) => keys.map((key) => ({ key: key as Inspection["items"][number]["key"], ok: true, note: null }));
  const inspections: Inspection[] = [
    {
      id: "ins_fl01", equipment: { id: ids.fl01, code: "FL 01" }, section_id: ids.sectionNorth, inspected_by_name: "Farai Ncube",
      inspected_at: t("06:35"), items: okItems(PRESTART_ITEMS.map((i) => i.key)), result: "pass", defects_note: null,
    },
    {
      id: "ins_tt01", equipment: { id: ids.tt01, code: "TT 01" }, section_id: ids.sectionNorth, inspected_by_name: "Farai Ncube",
      inspected_at: t("06:38"), items: okItems(PRESTART_ITEMS.map((i) => i.key)), result: "pass", defects_note: null,
    },
    {
      id: "ins_ex02", equipment: { id: ids.ex02, code: "EX 02" }, section_id: ids.sectionSouth, inspected_by_name: "Blessing Zulu",
      inspected_at: t("06:30"), items: okItems(PRESTART_ITEMS.map((i) => i.key)), result: "pass", defects_note: null,
    },
    {
      id: "ins_tt03", equipment: { id: ids.tt03, code: "TT 03" }, section_id: ids.sectionSouth, inspected_by_name: "Blessing Zulu",
      inspected_at: t("06:32"), items: okItems(PRESTART_ITEMS.map((i) => i.key)), result: "pass", defects_note: null,
    },
    {
      id: "ins_ex01", equipment: { id: ids.ex01, code: "EX 01" }, section_id: ids.sectionNorth, inspected_by_name: "Farai Ncube",
      inspected_at: t("06:40"), items: okItems(PRESTART_ITEMS.map((i) => i.key)), result: "pass", defects_note: null,
    },
    {
      id: "ins_tt02", equipment: { id: ids.tt02, code: "TT 02" }, section_id: ids.sectionNorth, inspected_by_name: "Farai Ncube",
      inspected_at: t("06:45"),
      items: PRESTART_ITEMS.map((i) => ({ key: i.key, ok: i.key !== "tracks_tyres", note: i.key === "tracks_tyres" ? "Rear left tyre flat" : null })),
      result: "defects", defects_note: "Rear left tyre flat — kept at base for a tyre change",
    },
  ];

  const checklists: MockDb["checklists"] = [
    {
      id: "chk_tinashe_start", kind: "start_of_shift", shift_id: shiftId, deployment_id: ids.exampleDeployment, employee_id: ids.employee,
      completed_at: t("06:42"), items: START_OF_SHIFT_ITEMS.map((i) => ({ key: i.key, ok: true })), ppe_ok: true, ppe_missing: null,
      handover_to_name: null, note: null,
    },
  ];

  const problemReports: MockDb["problemReports"] = [
    {
      id: "prb_tt02_tyre", client_id: "0190f000-0000-7000-8000-000000000002", received_at: t("06:47"), kind: "breakdown",
      equipment_id: ids.tt02, section_id: ids.sectionNorth, status: "open",
      description: "TT 02 rear left tyre flat. Kept at base for a tyre change.", reported_by_id: ids.supervisor,
      occurred_at: t("06:45"), has_photo: false,
      // ADD-77: the recorded cause, owner and fix.
      loss: {
        cause: "Puncture from a sharp rock on the north haul road", affected: "TT 02 · north haul road", owner: { id: "usr_farai", name: "Farai Ncube" },
        corrective_action: "Change the tyre and grade the haul road at the 2 km bend", expected_resolution_at: t("10:00"),
        recorded_by_name: "Tatenda Moyo", recorded_at: t("06:55"),
      },
    },
  ];

  const db: MockDb = {
    today,
    tenantId: ids.tenant,
    siteId: ids.site,
    siteName: "Riverbed",
    sections,
    people,
    equipment,
    profiles,
    shifts,
    attendance,
    clockEvents,
    deployments,
    events,
    pauses,
    measurements: { [ids.exampleDeployment]: exampleMeasurement },
    geofences,
    cameras,
    observations,
    fuelTanks,
    fuelMovements,
    fuelReconHistory,
    cashRequests,
    deliveryRecorders: {},
    // ADD-62a: the RBZ interbank mid rate, recorded by the cashier (8 Dec 2026: 26.5594 ZWG per USD).
    exchangeRates: [
      {
        id: "fx_rbz_1", date: addDays(today, -2), zwg_per_usd: "26.5594", source: "RBZ interbank mid rate (daily sheet)",
        recorded_by_name: "Nyasha Gumbo", recorded_at: harareTime(addDays(today, -2), "09:00"),
      },
    ],
    budgetPlans,
    oreGradings,
    dailyPlans,
    taskPlans,
    stockpiles,
    tripCounts,
    washPlantRuns,
    washPlantSettings,
    washPlantTargets,
    cleanProduction,
    hireAgreements,
    hireEntries,
    hireMoney,
    kitchenItems,
    kitchenMovements,
    kitchenMealPlans,
    payTerms,
    payRuns: [],
    payAdjustments: [],
    payPayments: [],
    // additions.md §L: nothing refused or changed yet; the cash book waits for its opening balance.
    splitAttempts: [],
    amendmentPeople: {},
    closureProposers: {},
    obligationRaisers: {},
    cashBookEntries: [],
    // CQ-84: the Fuel Controller recorded each delivery's invoice price; the cashier verified the older one.
    fuelPrices: [
      {
        id: "fp_open", movement_id: "fm_delivery_open", kind: "invoice", supplier: "Zuva Petroleum", reference: "ZP-5371", document_date: addDays(today, -10), usd_per_l: "1.52",
        recorded_by_name: "Chipo Sibanda", recorded_by_id: ids.storekeeper, recorded_at: harareTime(addDays(today, -10), "11:00"),
        verified_by_name: "Nyasha Gumbo", verified_at: harareTime(addDays(today, -9), "09:00"),
      },
      {
        id: "fp_week", movement_id: "fm_delivery", kind: "invoice", supplier: "Zuva Petroleum", reference: "ZP-5498", document_date: addDays(today, -3), usd_per_l: "1.55",
        recorded_by_name: "Chipo Sibanda", recorded_by_id: ids.storekeeper, recorded_at: harareTime(addDays(today, -3), "11:00"), verified_by_name: null, verified_at: null,
      },
    ],
    fuelApprovers: {},
    // CQ-86: the hire agreement's overtime terms, structured (clause 7).
    hireOvertimeTerms: [
      {
        id: "hot_fl01", agreement_id: "hire_fl01", effective_from: addDays(today, -10), included_hours_per_day: 8, hours_basis: "chargeable", overtime_rate: null,
        multiplier: 1.5, rounding: "half_hour", note: "From clause 7 of the agreement", recorded_by_name: "Tatenda Moyo", recorded_at: harareTime(addDays(today, -10), "08:05"),
      },
    ],
    // ADD-79: the base camp point until a Site manager confirms it; Farai's look at the sky this morning.
    siteLocation: { lat: -17.1, lon: 31.05, source: "base_camp", confirmed_by_name: null, confirmed_at: null },
    weatherAssessments: [
      { id: "wa_today", date: today, shift_id: shiftId, assessment: "suitable", note: "Clear sky, haul roads dry", decision: null, recorded_by_name: "Farai Ncube", recorded_at: t("06:10") },
    ],
    cashRequesters,
    materialRecords,
    corrections,
    correctionRequesters,
    notifications,
    problemReports,
    delayNotes: [],
    fuelRequests,
    shiftRequests,
    safetyRules: {
      version: 1,
      rules: [
        "Wear your hard hat, reflective vest and safety boots at all times in the pit.",
        "Nobody walks inside an excavator's swing area while it works.",
        "Walk around your machine and check it before you start it.",
        "Keep 3 machine lengths from the edge of a pit wall or stockpile.",
        "Stop work and press Safety stop if anything is unsafe. You will never be blamed for it.",
        "No alcohol or drugs on site. Tell your manager if you are not fit to work.",
      ],
      updated_by_name: "Tatenda Moyo",
      updated_at: y("08:00"),
    },
    safetyAcks: [],
    chatMessages: [
      {
        id: "msg_1", author: { id: ids.pm, name: "Tatenda Moyo", role: "site_manager", job: "Site manager" },
        body: "Good morning all. The wash plant stops 12:00–12:30 for a screen change. Keep loads at the stockpile until then.",
        sent_at: t("06:20"), ack_count: 2, acked_by_me: false, mine: false,
        acks: [
          { user_id: ids.supervisor, name: "Farai Ncube", role: "site_manager", acknowledged_at: t("06:25") },
          { user_id: ids.employee, name: "Tinashe Dube", role: "employee", acknowledged_at: t("06:41") },
        ],
      },
      {
        id: "msg_2", author: { id: ids.employee, name: "Tinashe Dube", role: "employee", job: "Excavator operator" },
        body: "EX 01 checked and ready. Who is driving TT 02 today?", sent_at: t("06:45"), ack_count: 0, acked_by_me: false, mine: false, acks: [],
      },
    ],
    inspections,
    checklists,
    assignmentConfirmations: {
      [ids.exampleDeployment]: { confirmed_at: t("06:41"), confirmed_by_name: "Tinashe Dube" },
      // ADD-19: EX 02 is at work with a confirmed operator.
      [ids.southDeployment]: { confirmed_at: t("06:42"), confirmed_by_name: "Tapiwa Mlambo" },
    },
    shiftClosures: [],
    shiftHours: [],
    // #24: the tipper driver's machine comes from the crew list; operators get theirs from the release.
    crewAssignments: [
      {
        shift_id: shiftId, employee_id: "usr_kuda", section_id: ids.sectionNorth, equipment: { id: ids.tt01, code: "TT 01" },
        task: "Haul to the wash plant", assigned_by_name: "Farai Ncube", assigned_at: t("06:35"), confirmed_at: t("06:46"),
      },
      {
        shift_id: shiftId, employee_id: "usr_takudzwa", section_id: ids.sectionNorth, equipment: null, task: "Clear the haul road",
        assigned_by_name: "Farai Ncube", assigned_at: t("06:36"), confirmed_at: null,
      },
    ],
    crewListConfirmations: [{ shift_id: shiftId, section_id: ids.sectionNorth, confirmed_by_name: "Farai Ncube", confirmed_at: t("06:50") }],
    // #41: one crew task and one personal task.
    // ADD-29 / ADD-30: costs and the gold sold, entered by the Project Manager.
    costEntries: [
      ["cost_y_hire", yesterday, "hire", "TT 03 hired from Mazowe Haulage, 1 day", "150.00", "TT 03", "Mazowe Haulage", "day", 1, "MH-2291", y("17:00")],
      ["cost_y_wages", yesterday, "wages", "Day wages, North and South crews", "420.00", null, null, null, null, null, y("17:10")],
      ["cost_y_diesel", yesterday, "fuel", "Diesel delivery 2000 L at $1.55/L", "3100.00", null, "Zuva Petroleum", null, null, "ZP-5512", y("10:00")],
      ["cost_t_hire", today, "hire", "TT 03 hired from Mazowe Haulage, 1 day", "150.00", "TT 03", "Mazowe Haulage", "day", 1, null, t("06:30")],
      ["cost_t_running", today, "running", "Grease, filters and a tyre patch kit", "60.00", null, "Bindura Motor Spares", null, null, "BMS-118", t("10:30")],
    ].map(([id, date, category, description, amount, equipment_code, supplier, rate_basis, quantity, invoice_ref, recorded_at]) => ({
      id, date, category, description, amount: { amount, currency: "USD" }, equipment_code, supplier, rate_basis, quantity, invoice_ref,
      cash_request_id: null, recorded_by_name: "Tatenda Moyo", recorded_at, corrected: false,
    })) as MockDb["costEntries"],
    goldSales: [
      {
        id: "gs_y_fidelity", date: yesterday, grams: 30, price_per_g: { amount: "78.00", currency: "USD" }, value: { amount: "2340.00", currency: "USD" },
        buyer: "Fidelity Gold Refinery", reference: "FGR-4471", recorded_by_name: "Tatenda Moyo", recorded_at: y("18:30"),
      },
    ],
    crewTasks: [
      {
        id: "tsk_north_ramp", shift_id: shiftId, section_id: ids.sectionNorth, employee: null, title: "Clear spillage at the wash-plant ramp",
        location: null, equipment: null, starts_at: null, ends_at: null,
        created_by_name: "Farai Ncube", created_at: t("06:38"), done_at: null, done_by_name: null,
      },
      {
        id: "tsk_tinashe_grease", shift_id: shiftId, section_id: ids.sectionNorth, employee: { id: ids.employee, name: "Tinashe Dube" },
        title: "Grease the EX 01 bucket pins at lunch",
        // ADD-75: a timed task with its place and machine.
        location: "North pit (block B)", equipment: { id: ids.ex01, code: "EX 01" }, starts_at: t("12:00"), ends_at: t("12:30"),
        created_by_name: "Farai Ncube", created_at: t("06:39"), done_at: null, done_by_name: null,
      },
    ],
    settings: {
      operating_rules: {
        default_departure_alert_after_min: 15,
        default_low_fuel_warning_margin_l: 10,
        pause_delay_after_min: 30,
        slow_cycle_threshold_pct: 25,
        pm_may_record_fuel_issue: true,
        baseline_t_per_l: 2,
      },
      role_permissions: Object.fromEntries(Object.entries(ROLE_PERMISSIONS).map(([role, perms]) => [role, [...perms]])) as MockDb["settings"]["role_permissions"],
      version: 1,
      updated_by_name: "Tatenda Moyo",
      updated_at: harareTime(addDays(today, -30), "09:00"),
    },
    platform,
    tenants,
    otherTenantUsers,
    lastSignIn,
    featureFlags,
    nextId: 1,
  };
  // additions.md Phase 8 (CQ-78): this week's pay run, prepared by Tatenda and waiting for an
  // executive. Its base pay comes from the seeded attendance and clock-ins (payroll.ts).
  const payWeekStart = addDays(today, -6);
  db.payRuns = [
    {
      id: "pr_week", period_from: payWeekStart, period_to: today, version: 1, snapshot: snapshotRun(db, payWeekStart, today),
      prepared_by_id: "usr_tatenda", prepared_by_name: "Tatenda Moyo", prepared_at: t("06:30"), approved_by_name: null, approved_at: null,
      history: [{ kind: "prepared", actor_name: "Tatenda Moyo", at: t("06:30"), note: null }], approvals: [],
    },
  ];
  db.payAdjustments = [
    { id: "pa_tinashe", run_id: "pr_week", employee_id: ids.employee, kind: "allowance", amount: usd("5.00"), note: "Night meal allowance", recorded_by_name: "Tatenda Moyo", recorded_at: t("06:35") },
    { id: "pa_kuda", run_id: "pr_week", employee_id: "usr_kuda", kind: "advance", amount: usd("5.00"), note: "Advance paid on Monday", recorded_by_name: "Tatenda Moyo", recorded_at: t("06:36") },
  ];
  // additions.md §L (CQ-84): fuel beyond the plan in USD, oldest delivery first, as the handler values it.
  for (const f of db.fuelRequests) f.money_check = f.plan_check && !f.plan_check.within ? moneyCheck(db, f.litres_requested) : null;
  return db;
}
