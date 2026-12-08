/**
 * Valid sample payloads based on the client's Riverbed example shift (claude.md §8).
 * Test-only: import from "@mine360/schemas/testing". Never used by app code.
 */
import type {
  Attendance,
  Camera,
  CashRequest,
  ClockEvent,
  Correction,
  CvObservation,
  Deployment,
  DeploymentEstimates,
  DeploymentEvent,
  Equipment,
  EstimateValue,
  FuelMovement,
  FuelReconRow,
  FuelTank,
  Geofence,
  LivePosition,
  MaterialRecord,
  Me,
  Notification,
  OperatingProfile,
  OverviewSummary,
  PlatformHealth,
  ProblemDetails,
  Shift,
} from "../index";

export const meSiteManager: Me = {
  id: "usr_farai",
  name: "Farai Ncube",
  role: "site_manager",
  permissions: ["deployment.release", "attendance.mark"],
  section_ids: ["sec_north"],
  tenant_id: "ten_riverbed",
  site_id: "site_riverbed",
};

export const ex01: Equipment = {
  id: "eq_ex01",
  code: "EX 01",
  category: "excavator",
  make_model: null,
  tank_capacity_l: 300,
  status: "available",
  version: 3,
};

export const ex01Profile: OperatingProfile = {
  id: "op_ex01_v1",
  equipment_id: "eq_ex01",
  valid_from: "2026-11-01T00:00:00Z",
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
  figures_source: "Manufacturer sheet",
  checked_by_name: "Tatenda Moyo",
  created_at: "2026-11-01T06:00:00Z",
};

export const shift: Shift = {
  id: "shf_2026_11_26",
  date: "2026-11-26",
  kind: "day",
  starts_at: "2026-11-26T04:00:00Z",
  ends_at: "2026-11-26T16:00:00Z",
  site_id: "site_riverbed",
  section_ids: ["sec_north"],
  target_t: 576,
  section_targets: [],
  notes: null,
  planned_by_name: "Tatenda Moyo",
};

export const deployment: Deployment = {
  id: "dep_001",
  shift_id: "shf_2026_11_26",
  section_id: "sec_north",
  primary_equipment: { id: "eq_ex01", code: "EX 01" },
  operator: { id: "emp_tinashe", name: "Tinashe Dube" },
  support_equipment: [
    { id: "eq_fl01", code: "FL 01", role: "loader" },
    { id: "eq_tt01", code: "TT 01", role: "tipper" },
  ],
  support_unavailable_reason: null,
  status: "returned",
  // Harare is UTC+2: release 07:00 local = 05:00Z.
  planned_start_at: "2026-11-26T06:15:00Z",
  planned_finish_at: "2026-11-26T11:15:00Z",
  one_way_distance_km: 4,
  planned_working_h: 4,
  planned_idle_h: 1,
  fuel_at_release_l: 240,
  fuel_check_method: "dipstick",
  departure_alert_after_min: 30,
  low_fuel_warning_margin_l: 8,
  cancel_reason: null,
  snapshot: ex01Profile,
};

export const departedByCamera: DeploymentEvent = {
  id: "evt_dep_cam",
  kind: "departed",
  occurred_at: "2026-11-26T05:18:00Z",
  recorded_at: "2026-11-26T05:18:04Z",
  source: "camera",
  reported_by_name: null,
  camera_observation_id: "obs_1",
  payload: {},
};

export const departedManual: DeploymentEvent = {
  id: "evt_dep_manual",
  kind: "departed",
  occurred_at: "2026-11-26T05:20:00Z",
  recorded_at: "2026-11-26T05:25:00Z",
  source: "manual",
  reported_by_name: "Farai Ncube",
  payload: { note: "Seen leaving camp" },
};

function estimate(kind: EstimateValue["kind"], value: number | null, unit: string, available = true): EstimateValue {
  return { kind, value, unit, assumptions: [], available };
}

export const estimates: DeploymentEstimates = {
  fuel: {
    travel_l: estimate("expected", 16, "L"),
    working_l: estimate("expected", 80, "L"),
    idle_l: estimate("expected", 5, "L"),
    total_l: estimate("expected", 101, "L"),
    remaining_after_return_l: estimate("expected", 139, "L"),
    low_fuel_threshold_l: estimate("expected", 48, "L"),
  },
  output: {
    expected_t: estimate("expected", 576, "t"),
    camera_estimate_t: estimate("camera_estimate", 552, "t"),
    gps_estimate: null,
    forecast_t: estimate("forecast", null, "t", false),
    measured_t: estimate("measured", 520, "t"),
  },
  scoops: { expected: 240, accepted: 230 },
};

export const clockIn: ClockEvent = {
  id: "clk_1",
  employee_id: "emp_tinashe",
  kind: "in",
  occurred_at: "2026-11-26T04:45:00Z",
  recorded_at: "2026-11-26T04:45:02Z",
  lat: -17.83,
  lon: 31.05,
  accuracy_m: 12,
  inside_site: true,
  method: "app",
};

/** ADD-40: a Site manager clocked the worker in: no location, Manual (by Farai Ncube). */
export const managerClockIn: ClockEvent = {
  id: "clk_2",
  employee_id: "emp_tinashe",
  kind: "in",
  occurred_at: "2026-11-26T04:40:00Z",
  recorded_at: "2026-11-26T04:41:10Z",
  lat: null,
  lon: null,
  accuracy_m: null,
  inside_site: null,
  method: "supervisor",
  recorded_by_name: "Farai Ncube",
};

export const attendance: Attendance = {
  employee: { id: "emp_tinashe", name: "Tinashe Dube" },
  shift_id: "shf_2026_11_26",
  status: "present",
  reason: null,
  marked_by_name: "Farai Ncube",
  marked_at: "2026-11-26T04:50:00Z",
  clock_in: clockIn,
  mismatch: null,
};

export const livePosition: LivePosition = {
  type: "position",
  equipment_id: "eq_ex01",
  code: "EX 01",
  category: "excavator",
  lat: -17.83,
  lon: 31.06,
  heading_deg: 90,
  speed_kmh: 5,
  state: "travelling",
  operator_name: "Tinashe Dube",
  state_since: "2026-11-26T05:18:00Z",
  ts: "2026-11-26T05:30:00Z",
};

export const geofence: Geofence = {
  id: "gf_camp",
  name: "Base camp",
  kind: "base_camp",
  geojson: { type: "Polygon", coordinates: [[[31.05, -17.83], [31.06, -17.83], [31.06, -17.84], [31.05, -17.83]]] },
};

export const camera: Camera = {
  id: "cam_exit",
  name: "Camp exit",
  purpose: "base_exit",
  assigned_equipment_code: null,
  health: "ok",
  last_frame_at: "2026-11-26T05:29:59Z",
  simulated: true,
};

export const observation: CvObservation = {
  id: "obs_1",
  camera_id: "cam_exit",
  kind: "departure",
  observed_at: "2026-11-26T05:18:00Z",
  equipment_code: "EX 01",
  confidence: 0.93,
  status: "accepted",
  cycle_duration_s: null,
  late: false,
  simulated: true,
};

export const fuelTank: FuelTank = {
  id: "tank_main",
  name: "Main diesel tank",
  capacity_l: 10000,
  book_balance_l: 6200,
  last_count: { litres: 6180, counted_at: "2026-11-25T16:00:00Z" },
};

export const fuelIssue: FuelMovement = {
  id: "fm_1",
  tank_id: "tank_main",
  kind: "issue",
  litres: 240,
  equipment_code: "EX 01",
  deployment_id: "dep_001",
  occurred_at: "2026-11-26T04:55:00Z",
  recorded_by_name: "Storekeeper",
  evidence: null,
};

export const fuelReconRow: FuelReconRow = {
  equipment_code: "EX 01",
  date: "2026-11-26",
  issued_l: 240,
  field_recorded_l: 240,
  estimated_l: 101,
  sensor_l: null,
  variance_flag: false,
};

export const cashRequest: CashRequest = {
  id: "cash_1",
  section_id: "sec_north",
  requested_by_name: "Farai Ncube",
  purpose: "Spare hydraulic hose",
  amount: { amount: "200.00", currency: "USD" },
  state: "accounted",
  released: { amount: "200.00", currency: "USD" },
  verified: { amount: "180.00", currency: "USD" },
  returned: { amount: "20.00", currency: "USD" },
  unexplained: { amount: "0.00", currency: "USD" },
  events: [
    { id: "ce_1", kind: "requested", amount: { amount: "200.00", currency: "USD" }, actor_name: "Farai Ncube", occurred_at: "2026-11-26T05:00:00Z", note: null },
  ],
  receipts: [
    { id: "rc_1", amount: { amount: "180.00", currency: "USD" }, file_url: "/files/rc_1.jpg", status: "verified", verified_by_name: "Tatenda Moyo" },
  ],
};

export const materialRecord: MaterialRecord = {
  id: "mr_1",
  stage: "stockpiled",
  quantity: 520,
  unit: "t",
  method: "Weighbridge",
  from_section: "sec_north",
  to_section: "wash_plant",
  linked_from_id: null,
  confirmed_by_name: "Tatenda Moyo",
  occurred_at: "2026-11-26T12:00:00Z",
  reporting_period: "2026-11-26",
};

export const correction: Correction = {
  id: "cor_1",
  target_type: "deployment_event",
  target_id: "evt_dep_manual",
  field: "occurred_at",
  old_value: "2026-11-26T05:20:00Z",
  new_value: "2026-11-26T05:19:00Z",
  reason: "Watch was fast",
  requested_by_name: "Farai Ncube",
  requested_at: "2026-11-26T13:00:00Z",
  decision: "pending",
  decided_by_name: null,
  decision_note: null,
};

export const notification: Notification = {
  id: "ntf_1",
  kind: "low_fuel",
  title: "EX 01 low fuel",
  body: "Estimated remaining fuel is near the 48 L threshold.",
  severity: "warning",
  link: "/deployments/dep_001",
  created_at: "2026-11-26T10:00:00Z",
  acked_at: null,
};

export const overview: OverviewSummary = {
  spend_today: { amount: "200.00", currency: "USD" },
  cash_unexplained: { amount: "0.00", currency: "USD" },
  fuel_concerns: 1,
  machines: { working: 3, idle: 1, travelling: 1, off: 2, stale: 0 },
  output: { expected_t: 576, measured_t: 520 },
  open_alerts: 2,
};

export const platformHealth: PlatformHealth = {
  api: { p95_ms: 180, error_rate: 0.002 },
  db: { ok: true, disk_pct: 41 },
  ingest_lag_s: 2,
  ws_connections: 14,
  last_backup_at: "2026-11-26T02:00:00Z",
  devices: [{ id: "dev_1", kind: "gps_tracker", name: "EX 01 tracker", last_seen_at: "2026-11-26T05:30:00Z", status: "online" }],
};

export const bookingConflict: ProblemDetails = {
  type: "https://mine360.app/errors/booking-conflict",
  title: "Equipment already booked",
  status: 409,
  code: "BOOKING_CONFLICT",
  detail: "TT 01 is in deployment D-2026-1126-004 until 14:05",
  errors: [{ field: "support_equipment_ids[1]", message: "Already booked" }],
};
