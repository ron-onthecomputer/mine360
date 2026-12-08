import { describe, expect, it } from "vitest";
import {
  Attendance,
  Camera,
  CashRequest,
  ClockEvent,
  Correction,
  CreateDelayNoteRequest,
  CreateProblemReportRequest,
  CvObservation,
  Deployment,
  DeploymentEstimates,
  DeploymentEvent,
  Equipment,
  FinishDeploymentRequest,
  FuelMovement,
  FuelReconRow,
  FuelTank,
  Geofence,
  LivePosition,
  LoginResponse,
  MaterialRecord,
  Me,
  Notification,
  OperatingProfile,
  OverviewSummary,
  Paginated,
  parsePositionsMessage,
  PlatformHealth,
  ProblemDetails,
  ReleaseDeploymentRequest,
  Shift,
  StartPauseRequest,
} from "./index";
import * as samples from "./testing/samples";

describe("entity schemas accept valid samples", () => {
  const cases = [
    ["Me", Me, samples.meSiteManager],
    ["Equipment", Equipment, samples.ex01],
    ["OperatingProfile", OperatingProfile, samples.ex01Profile],
    ["Shift", Shift, samples.shift],
    ["Deployment", Deployment, samples.deployment],
    ["DeploymentEvent (camera)", DeploymentEvent, samples.departedByCamera],
    ["DeploymentEvent (manual)", DeploymentEvent, samples.departedManual],
    ["DeploymentEstimates", DeploymentEstimates, samples.estimates],
    ["ClockEvent", ClockEvent, samples.clockIn],
    ["ClockEvent (by a manager, ADD-40)", ClockEvent, samples.managerClockIn],
    ["Attendance", Attendance, samples.attendance],
    ["LivePosition", LivePosition, samples.livePosition],
    ["Geofence", Geofence, samples.geofence],
    ["Camera", Camera, samples.camera],
    ["CvObservation", CvObservation, samples.observation],
    ["FuelTank", FuelTank, samples.fuelTank],
    ["FuelMovement", FuelMovement, samples.fuelIssue],
    ["FuelReconRow", FuelReconRow, samples.fuelReconRow],
    ["CashRequest", CashRequest, samples.cashRequest],
    ["MaterialRecord", MaterialRecord, samples.materialRecord],
    ["Correction", Correction, samples.correction],
    ["Notification", Notification, samples.notification],
    ["OverviewSummary", OverviewSummary, samples.overview],
    ["PlatformHealth", PlatformHealth, samples.platformHealth],
    ["ProblemDetails", ProblemDetails, samples.bookingConflict],
  ] as const;

  it.each(cases)("%s", (_name, schema, sample) => {
    expect(schema.parse(sample)).toEqual(sample);
  });

  it("accepts optional response fields as null or missing", () => {
    const { make_model: _omitted, ...withoutMakeModel } = samples.ex01;
    expect(Equipment.safeParse(withoutMakeModel).success).toBe(true);
    expect(Equipment.safeParse({ ...samples.ex01, make_model: null }).success).toBe(true);
  });

  it("parses a paginated list", () => {
    const page = { items: [samples.ex01], next_cursor: null, limit_applied: 50 };
    expect(Paginated(Equipment).parse(page)).toEqual(page);
  });

  it("parses login responses", () => {
    expect(LoginResponse.safeParse({ access_token: "jwt", me: samples.meSiteManager }).success).toBe(true);
  });
});

describe("entity schemas reject invalid data", () => {
  it("rejects an unknown deployment status", () => {
    expect(Deployment.safeParse({ ...samples.deployment, status: "parked" }).success).toBe(false);
  });

  it("rejects a time source outside camera/gps/manual/system (INV-02)", () => {
    expect(DeploymentEvent.safeParse({ ...samples.departedManual, source: "guess" }).success).toBe(false);
  });

  it("rejects timestamps that are not ISO 8601", () => {
    expect(DeploymentEvent.safeParse({ ...samples.departedByCamera, occurred_at: "26/11/2026 07:18" }).success).toBe(false);
  });

  it("rejects money as a float instead of a decimal string", () => {
    expect(CashRequest.safeParse({ ...samples.cashRequest, amount: { amount: 200, currency: "USD" } }).success).toBe(false);
    expect(CashRequest.safeParse({ ...samples.cashRequest, amount: { amount: "200", currency: "EUR" } }).success).toBe(false);
  });

  it("rejects a list without limit_applied (needed for exports, INV-26)", () => {
    expect(Paginated(Equipment).safeParse({ items: [], next_cursor: null }).success).toBe(false);
  });

  it("rejects a missing snapshot on a deployment (INV-05)", () => {
    const { snapshot: _snapshot, ...withoutSnapshot } = samples.deployment;
    expect(Deployment.safeParse(withoutSnapshot).success).toBe(false);
  });

  it("rejects an out-of-range latitude", () => {
    expect(LivePosition.safeParse({ ...samples.livePosition, lat: 123 }).success).toBe(false);
  });
});

describe("request schemas", () => {
  const release = {
    shift_id: "shf_2026_11_26",
    section_id: "sec_north",
    primary_equipment_id: "eq_ex01",
    operator_id: "emp_tinashe",
    support_equipment_ids: ["eq_fl01"],
    planned_start_at: "2026-11-26T06:15:00Z",
    planned_finish_at: "2026-11-26T11:15:00Z",
    one_way_distance_km: 4,
    planned_working_h: 4,
    planned_idle_h: 1,
    fuel_at_release_l: 240,
    fuel_check_method: "dipstick",
    departure_alert_after_min: 30,
    low_fuel_warning_margin_l: 8,
  };

  it("accepts a valid release and rejects negative fuel", () => {
    expect(ReleaseDeploymentRequest.safeParse(release).success).toBe(true);
    expect(ReleaseDeploymentRequest.safeParse({ ...release, fuel_at_release_l: -1 }).success).toBe(false);
  });

  it("requires a reason and the engine answer for a pause (INV-12)", () => {
    expect(StartPauseRequest.safeParse({ reason: "Waiting for tipper", engine_running: false, started_at: "2026-11-26T08:00:00Z" }).success).toBe(true);
    expect(StartPauseRequest.safeParse({ reason: "", engine_running: false, started_at: "2026-11-26T08:00:00Z" }).success).toBe(false);
    expect(StartPauseRequest.safeParse({ reason: "Waiting", started_at: "2026-11-26T08:00:00Z" }).success).toBe(false);
  });

  describe("finish measurement (INV-10)", () => {
    const occurred_at = "2026-11-26T11:15:00Z";

    it("accepts a measured quantity with unit and method", () => {
      const result = FinishDeploymentRequest.safeParse({
        occurred_at,
        measurement: { status: "measured", quantity: 520, unit: "t", method: "Weighbridge" },
      });
      expect(result.success).toBe(true);
    });

    it("accepts a missing measurement with a reason", () => {
      const result = FinishDeploymentRequest.safeParse({
        occurred_at,
        measurement: { status: "not_yet_available", reason_if_missing: "Weighbridge closed" },
      });
      expect(result.success).toBe(true);
    });

    it("rejects a measured status without quantity, unit and method", () => {
      const result = FinishDeploymentRequest.safeParse({ occurred_at, measurement: { status: "measured" } });
      expect(result.success).toBe(false);
      const paths = result.error?.issues.map((issue) => issue.path.join("."));
      expect(paths).toEqual(
        expect.arrayContaining(["measurement.quantity", "measurement.unit", "measurement.method"]),
      );
    });

    it("rejects a missing measurement without a reason", () => {
      const result = FinishDeploymentRequest.safeParse({ occurred_at, measurement: { status: "not_measurable" } });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["measurement", "reason_if_missing"]);
    });
  });

  it("requires a client_id on offline-capable field reports (INV-22)", () => {
    const base = { description: "Hydraulic leak", occurred_at: "2026-11-26T09:00:00Z" };
    expect(CreateProblemReportRequest.safeParse({ ...base, client_id: "0193b0c0-0000-7000-8000-000000000001" }).success).toBe(true);
    expect(CreateProblemReportRequest.safeParse(base).success).toBe(false);
    expect(
      CreateDelayNoteRequest.safeParse({ client_id: "c1", deployment_id: "dep_001", reason: "", occurred_at: base.occurred_at }).success,
    ).toBe(false);
  });
});

describe("positions WebSocket messages", () => {
  it("parses the snapshot and position messages", () => {
    const snapshot = parsePositionsMessage(JSON.stringify({ type: "snapshot", items: [samples.livePosition] }));
    expect(snapshot).toEqual({ type: "snapshot", items: [samples.livePosition] });
    expect(parsePositionsMessage(JSON.stringify(samples.livePosition))).toEqual(samples.livePosition);
  });

  it("returns null for malformed or unknown frames", () => {
    expect(parsePositionsMessage("not json")).toBeNull();
    expect(parsePositionsMessage(JSON.stringify({ type: "hello" }))).toBeNull();
    expect(parsePositionsMessage(JSON.stringify({ ...samples.livePosition, state: "flying" }))).toBeNull();
  });
});
