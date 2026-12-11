import { CleanProductionRecord, Paginated, ProblemDetails, WashPlantDay, WashPlantLimits, WashPlantSettings, WashPlantTarget } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { at, useMockApi, type CallResult } from "./test/harness";

/** additions.md Phase 4 (CQ-74): the same cases as backend/tests/test_wash_plant.py. Seed day 26 Nov, now 19:00. */
const { call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const DAY = "2026-11-26";
const SHIFT = "shf_2026_11_26";

async function limits(token: string, pile = "pile_hg1") {
  return WashPlantLimits.parse((await call("GET", `/wash-plant/limits?shift_id=${SHIFT}&pile_id=${pile}`, { token })).body);
}

describe("wash plant shift targets (ADD-69)", () => {
  it("shows the limits, the observed rate and recovery, and names the limiting factor", async () => {
    const manager = await login("manager");
    const l = await limits(manager);
    expect(l).toMatchObject({ shift_h: 12, planned_stoppage_h: null, operating_h: 12, throughput_tph: 50, loading_capacity_tph: null, recovery_pct: 85, pile_grade_g_per_t: 0.08 });
    // Median of 470/8.5 and 520/9.5.
    expect(l.observed_tph).toMatchObject({ value: 55, runs: 2 });
    // 67 g from 990 t × 0.08 g/t.
    expect(l.observed_recovery_pct).toMatchObject({ value: 84.6, runs: 2 });
    expect(l.limits.find((x) => x.factor === "throughput")).toMatchObject({ max_t: 600, configured: true });
    expect(l.limits.find((x) => x.factor === "loading_capacity")).toMatchObject({ max_t: null, configured: false });
    expect(l.limiting_factor).toBe(l.limits.filter((x) => x.max_t !== null).sort((a, b) => (a.max_t ?? 0) - (b.max_t ?? 0))[0]?.factor);
  });

  it("takes stoppages and loading capacity from the settings; a stale version is refused", async () => {
    const manager = await login("manager");
    const body = { throughput_tph: 50, loading_capacity_tph: 40, planned_stoppage_h: 2, recovery_pct: 85, version: 1 };
    const saved = await call("PUT", "/wash-plant/settings", { token: manager, body });
    const stale = await call("PUT", "/wash-plant/settings", { token: manager, body, key: "again" });
    const l = await limits(manager);
    expect(WashPlantSettings.parse(saved.body)).toMatchObject({ version: 2, updated_by_name: "Tatenda Moyo" });
    expect(problemOf(stale).code).toBe("VERSION_CONFLICT");
    expect(l.operating_h).toBe(10);
    expect(l.limits.find((x) => x.factor === "loading_capacity")).toMatchObject({ max_t: 400, configured: true });
  });

  it("sets a target per shift; above the limit needs a note; the day is the sum of its shifts", async () => {
    const manager = await login("manager");
    const l = await limits(manager);
    const over = (l.max_processable_t ?? 0) + 10;
    const noNote = await call("PUT", `/wash-plant/targets/${SHIFT}`, { token: manager, body: { pile_id: "pile_hg1", planned_feed_t: over, planned_processed_t: over } });
    const more = await call("PUT", `/wash-plant/targets/${SHIFT}`, { token: manager, body: { pile_id: "pile_hg1", planned_feed_t: 100, planned_processed_t: 120, note: "x" } });
    const ok = await call("PUT", `/wash-plant/targets/${SHIFT}`, { token: manager, body: { pile_id: "pile_hg1", planned_feed_t: Math.max(over, 450), planned_processed_t: 400, note: "Pile surveyed this morning" } });
    const boss = await call("PUT", `/wash-plant/targets/${SHIFT}`, { token: await login("boss"), body: { pile_id: "pile_hg1", planned_feed_t: 1, planned_processed_t: 1 } });
    const day = WashPlantDay.parse((await call("GET", `/wash-plant/day?date=${DAY}`, { token: manager })).body);

    expect(problemOf(noNote).errors?.[0]?.field).toBe("note");
    expect(problemOf(more).errors?.[0]?.field).toBe("planned_processed_t");
    expect(WashPlantTarget.parse(ok.body)).toMatchObject({ planned_processed_t: 400, set_by_name: "Tatenda Moyo", limiting_factor: l.limiting_factor });
    // 400 t × 0.08 g/t × 85 % — an estimate, never measured gold (INV-11).
    expect(WashPlantTarget.parse(ok.body).expected_gold_g).toMatchObject({ kind: "expected", value: 27.2 });
    expect(boss.status).toBe(403);
    expect(day).toMatchObject({ target_processed_t: 400, actual_fed_t: { kind: "measured", value: 520 }, actual_processed_t: { kind: "measured", value: 500 }, measured_gold_g: { value: 36 } });
  });
});

describe("clean production (ADD-70)", () => {
  async function record(token: string, id: string) {
    return CleanProductionRecord.parse((await call("GET", `/clean-production/${id}`, { token })).body);
  }

  it("lists the records with the expected gold as an estimate and concentrate apart from gold", async () => {
    const boss = await login("boss");
    const list = Paginated(CleanProductionRecord).parse((await call("GET", "/clean-production", { token: boss })).body);
    const done = list.items.find((c) => c.id === "cp_y");
    expect(done).toMatchObject({ status: "handed_over", differences: [], expected_gold_g: { kind: "expected", value: 31.96 } });
    expect(done?.weighings.find((w) => w.kind === "concentrate")).toMatchObject({ quantity: 3.8, unit: "kg" });
  });

  it("runs start → finish → weigh → verify by someone else → explain → hand over", async () => {
    const manager = await login("manager");
    const farai = await login("farai");
    const early = await call("POST", "/clean-production/cp_today/weighings", { token: manager, body: { kind: "gold_recovered", quantity: 30, method: "Scale" } });
    await call("POST", "/clean-production/cp_today/start", { token: manager, body: { occurred_at: at("18:30") } });
    const backwards = await call("POST", "/clean-production/cp_today/finish", { token: manager, body: { occurred_at: at("18:00") } });
    await call("POST", "/clean-production/cp_today/finish", { token: manager, body: { occurred_at: at("18:55"), interruptions: "Power cut 10 min" } });
    const noPlace = await call("POST", "/clean-production/cp_today/weighings", { token: manager, body: { kind: "concentrate", quantity: 4, method: "Platform scale" } });
    // 31 g against 35.36 g expected (520 t × 0.08 × 85 %) is within 15 %; 25 g cleaned is a 19.4 % loss.
    await call("POST", "/clean-production/cp_today/weighings", { token: manager, body: { kind: "gold_recovered", quantity: 31, method: "Scale" } });
    await call("POST", "/clean-production/cp_today/weighings", { token: farai, body: { kind: "cleaned_gold", quantity: 25, method: "Scale" } });
    let r = await record(manager, "cp_today");
    const gold = r.weighings.find((w) => w.kind === "gold_recovered")?.id ?? "";
    const cleaned = r.weighings.find((w) => w.kind === "cleaned_gold")?.id ?? "";
    const own = await call("POST", `/clean-production/cp_today/weighings/${gold}/verify`, { token: manager });
    await call("POST", `/clean-production/cp_today/weighings/${gold}/verify`, { token: farai });
    await call("POST", `/clean-production/cp_today/weighings/${cleaned}/verify`, { token: manager });
    const unexplained = await call("POST", "/clean-production/cp_today/handover", { token: manager, body: { received_by_id: "usr_farai", destination: "Gold room safe", occurred_at: at("18:58") } });
    await call("POST", "/clean-production/cp_today/explanation", { token: manager, body: { explanation: "Fine gold lost in the panning; retained tailings for re-run" } });
    const toSelf = await call("POST", "/clean-production/cp_today/handover", { token: manager, body: { received_by_id: "usr_tatenda", destination: "Safe", occurred_at: at("18:58") } });
    const handed = await call("POST", "/clean-production/cp_today/handover", { token: manager, body: { received_by_id: "usr_farai", destination: "Gold room safe", occurred_at: at("18:58") } });
    r = CleanProductionRecord.parse(handed.body);

    expect(problemOf(early).code).toBe("SEQUENCE_VIOLATION");
    expect(problemOf(backwards).code).toBe("SEQUENCE_VIOLATION");
    expect(problemOf(noPlace).errors).toEqual([{ field: "place", message: "Say where the concentrate was weighed" }]);
    expect(own.status).toBe(403);
    expect(problemOf(unexplained).code).toBe("SEQUENCE_VIOLATION");
    expect(problemOf(toSelf).errors?.[0]?.field).toBe("received_by_id");
    expect(r).toMatchObject({ status: "handed_over", interruptions: "Power cut 10 min", handover: { released_by_name: "Tatenda Moyo", received_by: { name: "Farai Ncube" } } });
    expect(r.differences.map((d) => d.kind)).toEqual(["cleaned_vs_recovered"]);
  });

  it("plans a record from runs and people; an unknown run is refused on its field", async () => {
    const manager = await login("manager");
    const bad = await call("POST", "/clean-production", { token: manager, body: { planned_date: DAY, planned_start_at: at("19:30"), run_ids: ["wr_today", "nope"], people_ids: ["usr_tatenda"] } });
    const good = await call("POST", "/clean-production", { token: manager, body: { planned_date: DAY, planned_start_at: at("19:30"), run_ids: ["wr_today"], people_ids: ["usr_tatenda"] } });
    const employee = await call("POST", "/clean-production", { token: await login("employee"), body: { planned_date: DAY, planned_start_at: at("19:30"), run_ids: ["wr_today"], people_ids: ["usr_tatenda"] } });
    expect(problemOf(bad).errors).toEqual([{ field: "run_ids[1]", message: "No such run" }]);
    expect(CleanProductionRecord.parse(good.body)).toMatchObject({ status: "planned", planned_by_name: "Tatenda Moyo", runs: [{ id: "wr_today", tonnes_fed: 520, gold_g: 36 }] });
    expect(employee.status).toBe(403);
  });
});
