import { PRESTART_ITEMS } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { at, useMockApi } from "./test/harness";

const { api, clock, call, login } = useMockApi();

type Item = Record<string, unknown>;

/** Moves the mock clock and signs in again (tokens are short-lived and time-bound). */
async function as(alias: string, hhmm: string) {
  clock.now = new Date(at(hhmm));
  return login(alias);
}

describe("fresh-day scenario and scripted simulated cameras", () => {
  it("starts the day with nothing planned or recorded yet", async () => {
    api.reset("fresh-day");
    const token = await as("manager", "06:30");
    const shifts = await call<{ items: Item[] }>("GET", "/shifts?from=2026-11-26", { token });
    expect(shifts.body.items).toEqual([]);
    const records = await call<{ items: Item[] }>("GET", `/material-records?from=${at("00:00")}`, { token });
    expect(records.body.items).toEqual([]);
    expect(api.stats().scenario).toBe("fresh-day");
  });

  it("plays the client's shift: camera departure 18 min after release, 230 cycles → 552 t camera estimate", async () => {
    api.reset("fresh-day");
    // ADD-15: the supervisor plans the day shift; the Project Manager sets the target.
    let token = await as("farai", "05:30");
    const shift = await call<Item>("POST", "/shifts", { token, body: { date: "2026-11-26", section_ids: ["sec_north"] } });
    expect(shift.status).toBe(201);
    token = await as("manager", "06:30");
    const targets = await call<Item>("PUT", `/shifts/${shift.body.id as string}/targets`, { token, body: { target_t: 1100, section_targets: [] } });
    expect(targets.body.target_t).toBe(1100);

    // ADD-07: the excavator and its support machines pass their pre-start checks before release.
    token = await as("farai", "06:50");
    for (const machine of ["eq_ex01", "eq_tt01", "eq_tt02"]) {
      const inspected = await call<Item>("POST", "/inspections", {
        token,
        body: { equipment_id: machine, section_id: "sec_north", inspected_at: at("06:50"), items: PRESTART_ITEMS.map((i) => ({ key: i.key, ok: true })) },
      });
      expect(inspected.status).toBe(201);
    }

    // ADD-43: the geologist's grading comes before the release.
    const graded = await call("POST", "/ore-gradings", {
      token,
      body: { date: "2026-11-26", work_area_id: "gf_north_pit", sand_pct: 62, grade_g_per_t: 0.08, label: "high", geologist_name: "Dr Rudo Chari" },
    });
    expect(graded.status).toBe(201);

    token = await as("farai", "07:00");
    const released = await call<Item>("POST", "/deployments", {
      token,
      body: {
        shift_id: shift.body.id, section_id: "sec_north", primary_equipment_id: "eq_ex01", operator_id: "usr_tinashe",
        support_equipment_ids: ["eq_tt01", "eq_tt02"], planned_start_at: at("07:00"), planned_finish_at: at("15:00"),
        one_way_distance_km: 4, planned_working_h: 4, planned_idle_h: 1, fuel_at_release_l: 240, fuel_check_method: "Dipstick",
        departure_alert_after_min: 15, low_fuel_warning_margin_l: 10, work_area_id: "gf_north_pit",
      },
    });
    expect(released.status).toBe(201);
    const id = released.body.id as string;

    token = await as("farai", "07:17");
    expect((await call<Item>("GET", `/deployments/${id}`, { token })).body.status).toBe("released");
    token = await as("farai", "07:30");
    expect((await call<Item>("GET", `/deployments/${id}`, { token })).body.status).toBe("departed");
    const timeline = await call<Item[]>("GET", `/deployments/${id}/timeline`, { token });
    expect(timeline.body.find((e) => e.kind === "departed")).toMatchObject({ source: "camera", occurred_at: at("07:18") });

    token = await as("farai", "08:15");
    expect((await call("POST", `/deployments/${id}/start`, { token, body: { occurred_at: at("08:15") } })).status).toBe(200);
    token = await as("farai", "10:30");
    const pause = await call<Item>("POST", `/deployments/${id}/pauses`, {
      token, body: { reason: "Waiting for trucks", engine_running: false, started_at: at("10:30") },
    });
    token = await as("farai", "10:45");
    await call("POST", `/deployments/${id}/pauses/${pause.body.id as string}/end`, { token, body: { ended_at: at("10:45") } });
    token = await as("farai", "13:15");
    await call("POST", `/deployments/${id}/finish`, {
      token, body: { occurred_at: at("13:15"), measurement: { status: "measured", quantity: 520, unit: "t", method: "Weighbridge tickets" } },
    });
    token = await as("farai", "14:05");
    await call("POST", `/deployments/${id}/return`, { token, body: { occurred_at: at("14:05") } });

    const estimates = await call<{ output: Record<string, { value: number | null }> }>("GET", `/deployments/${id}/estimates`, { token });
    expect(estimates.body.output.expected_t?.value).toBe(576);
    expect(estimates.body.output.camera_estimate_t?.value).toBe(552);
    expect(estimates.body.output.measured_t?.value).toBe(520);
  });
});

describe("failNext", () => {
  it("loses the answer after saving; the retry with the same key replays it (one record)", async () => {
    const token = await login("manager");
    const before = api.stats().materialRecords;
    const body = { stage: "processed", quantity: 10, unit: "t", method: "Plant meter", occurred_at: at("16:00"), reporting_period: "2026-11-26" };
    api.failNext({ method: "POST", path: "/material-records", mode: "lose-response" });
    await expect(call("POST", "/material-records", { token, body, key: "k-1" })).rejects.toThrow();
    const retry = await call("POST", "/material-records", { token, body, key: "k-1" });
    expect(retry.status).toBe(201);
    expect(retry.headers.get("Idempotent-Replayed")).toBe("true");
    expect(api.stats().materialRecords).toBe(before + 1);
  });
});
