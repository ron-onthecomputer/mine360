import { DailyPlan, Equipment, MaterialRecord, Paginated, ProblemDetails, ProductionPlanPeriod, Stockpile, StockpileSummary, TripCount, WashPlantRun } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { SEED_IDS } from "./seed";
import { at, useMockApi, type CallResult } from "./test/harness";

/** Phase 5 of addons-4.md: the same cases as backend/tests/test_stockpiles.py. Seed day 26 Nov, now 19:00. */
const { api, call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const DAY = "2026-11-26";

async function summary(token: string) {
  return StockpileSummary.parse((await call("GET", `/stockpiles/summary?date=${DAY}`, { token })).body);
}

describe("stockpiles (ADD-46, ADD-50)", () => {
  it("estimates each pile from the guard's trips × the average designed load of the day's tippers", async () => {
    const boss = await login("boss");
    const day = await summary(boss);

    expect(day.carry_capacity).toMatchObject({ avg_t: 18.33, tippers: [{ code: "TT 01", designed_capacity_t: 20 }, { code: "TT 02", designed_capacity_t: 20 }, { code: "TT 03", designed_capacity_t: 15 }] });
    const hg1 = day.piles.find((p) => p.pile.id === "pile_hg1");
    expect(hg1).toMatchObject({ trips: 26, estimated_t: { kind: "count_estimate", value: 476.58, available: true }, fed_t: 520 });
    expect(hg1?.estimated_t.assumptions[0]).toBe("26 trips counted by the gate guard");
    // INV-11: the survey stands beside the estimate, never merged.
    expect(hg1?.measured_t).toMatchObject({ kind: "measured", value: 520 });
    expect(day.piles.find((p) => p.pile.id === "pile_lg1")?.trips).toBe(10);
    expect(day.totals.trips).toBe(36);
  });

  it("lets a Site manager open and archive piles; an archived pile takes no trips", async () => {
    const manager = await login("manager");
    const guard = await login("guard");
    const created = await call("POST", "/stockpiles", { token: manager, body: { name: "HG-2 North rich seam", grade: "high" } });
    const twice = await call("POST", "/stockpiles", { token: manager, body: { name: "hg-2 north rich seam", grade: "low" } });
    const byGuard = await call("POST", "/stockpiles", { token: guard, body: { name: "X", grade: "low" } });
    const id = Stockpile.parse(created.body).id;
    await call("POST", `/stockpiles/${id}/archive`, { token: manager });
    const tap = await call("POST", "/trip-counts", { token: guard, body: { client_id: "c-1", pile_id: id, kind: "trip", tapped_at: at("18:50") } });

    expect(created.status).toBe(201);
    expect(problemOf(twice).errors).toEqual([{ field: "name", message: "HG-2 North rich seam is already an active pile" }]);
    expect(byGuard.status).toBe(403);
    expect(problemOf(tap).code).toBe("SEQUENCE_VIOLATION");
  });

  it("records an existing tipper's designed capacity; only for tippers", async () => {
    const manager = await login("manager");
    const set = await call("POST", `/equipment/${SEED_IDS.tt03}/carry-capacity`, { token: manager, body: { designed_capacity_t: 16 } });
    const loader = await call("POST", `/equipment/${SEED_IDS.fl01}/carry-capacity`, { token: manager, body: { designed_capacity_t: 5 } });
    expect(Equipment.parse(set.body).designed_capacity_t).toBe(16);
    expect(problemOf(loader).errors).toEqual([{ field: "designed_capacity_t", message: "Only for tippers" }]);
  });
});

describe("the guard's trip counter (ADD-49)", () => {
  it("counts a tap with the device's time, replays a resend, and reverses with Undo (never an edit)", async () => {
    const guard = await login("guard");
    const body = { client_id: "tap-1", pile_id: "pile_lg1", kind: "trip", tapped_at: at("18:40") };
    const first = await call("POST", "/trip-counts", { token: guard, body });
    const resend = await call("POST", "/trip-counts", { token: guard, body, key: "another-key" });
    const undo = await call("POST", "/trip-counts", { token: guard, body: { client_id: "tap-2", pile_id: "pile_lg1", kind: "undo", reverses_client_id: "tap-1", tapped_at: at("18:41") } });
    const twice = await call("POST", "/trip-counts", { token: guard, body: { client_id: "tap-3", pile_id: "pile_lg1", kind: "undo", reverses_client_id: "tap-1", tapped_at: at("18:42") } });
    const mine = Paginated(TripCount).parse((await call("GET", `/trip-counts?date=${DAY}&pile_id=pile_lg1`, { token: guard })).body).items;

    expect(TripCount.parse(first.body)).toMatchObject({ kind: "trip", tapped_at: at("18:40"), counted_by_name: "Kudzai Nhamo" });
    expect(TripCount.parse(resend.body).id).toBe(TripCount.parse(first.body).id);
    expect(TripCount.parse(undo.body)).toMatchObject({ kind: "undo", reverses_id: TripCount.parse(first.body).id });
    expect(problemOf(twice).errors).toEqual([{ field: "reverses_client_id", message: "Already undone" }]);
    expect(mine.find((t) => t.client_id === "tap-1")?.undone).toBe(true);
    expect((await summary(guard)).piles.find((p) => p.pile.id === "pile_lg1")?.trips).toBe(10); // +1 −1
  });

  it("does not let the guard undo someone else's trip, nor see management figures", async () => {
    const guard = await login("guard");
    const undo = await call("POST", "/trip-counts", { token: guard, body: { client_id: "u-1", pile_id: "pile_hg1", kind: "undo", reverses_client_id: "nobody", tapped_at: at("18:40") } });
    expect(problemOf(undo).errors).toEqual([{ field: "reverses_client_id", message: "No such trip" }]);
    expect((await call("GET", `/production-plans?from=${DAY}&to=${DAY}`, { token: guard })).status).toBe(403);
    expect((await call("GET", "/cash-requests", { token: guard })).status).toBe(403);
  });
});

describe("the wash plant (ADD-47) and the stages (ADD-45)", () => {
  it("records a day's entry and keeps fed and gold as their own stage records", async () => {
    const manager = await login("manager");
    const res = await call("POST", "/wash-plant-runs", {
      token: manager,
      body: { date: DAY, source_pile_id: "pile_lg1", tonnes_fed: 80, hours_run: 2, missing_reason: "Smelt tomorrow" },
    });
    const run = WashPlantRun.parse(res.body);
    const records = api.runtime.db().materialRecords.filter((m) => m.wash_run_id === run.id);
    const noReason = await call("POST", "/wash-plant-runs", { token: manager, body: { date: DAY, source_pile_id: "pile_lg1", tonnes_fed: 80 } });

    expect(run).toMatchObject({ tonnes_fed: 80, hours_run: 2, gold_g: null, missing_reason: "Smelt tomorrow", source_pile: { name: "LG-1 South low grade", grade: "low" } });
    expect(records.map((m) => [m.stage, m.quantity, m.pile?.id ?? null])).toEqual([["plant_fed", 80, "pile_lg1"]]);
    expect(problemOf(noReason)).toMatchObject({ code: "MEASUREMENT_REQUIRED_OR_REASON", errors: [{ field: "missing_reason", message: "Say why a value was not measured" }] });
  });

  it("needs the pile on a stockpiled record", async () => {
    const manager = await login("manager");
    const base = { quantity: 100, unit: "t", method: "Survey", occurred_at: at("17:00"), reporting_period: DAY };
    const noPile = await call("POST", "/material-records", { token: manager, body: { ...base, stage: "stockpiled" } });
    const ok = await call("POST", "/material-records", { token: manager, body: { ...base, stage: "stockpiled", pile_id: "pile_lg1" } });
    expect(problemOf(noPile).errors).toEqual([{ field: "pile_id", message: "Choose the pile it went to" }]);
    expect(MaterialRecord.parse(ok.body).pile).toEqual({ id: "pile_lg1", name: "LG-1 South low grade" });
  });
});

describe("actual tonnes per litre (ADD-53)", () => {
  it("divides the stockpile estimate by the fuel issued that day, beside the plan", async () => {
    const boss = await login("boss");
    const [day] = ProductionPlanPeriod.parse((await call("GET", `/production-plans?from=${DAY}&to=${DAY}`, { token: boss })).body).days;
    const actual = DailyPlan.parse(day).actual;
    expect(actual?.stockpile_t).toMatchObject({ kind: "count_estimate", value: 659.88 });
    expect(actual?.fuel_issued_l).toBeGreaterThan(0);
    expect(actual?.actual_t_per_l).toBe(Math.round((659.88 / (actual?.fuel_issued_l ?? 1)) * 100) / 100);
    expect(actual?.top_fuel.length).toBeGreaterThan(0);
  });
});
