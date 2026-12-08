import { CreateStockpileRequest, CreateTripCountRequest, CreateWashPlantRunRequest, IsoDate, type MaterialRecord, type WashPlantRun } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { addDays, harareDate, harareTime } from "../clock";
import { paginate } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import { stockpileSummary, tripView } from "../stockpiles";
import type { MockDb, MockTripCount } from "../types";

const PILE_READERS = ["production.view", "shift.plan", "trip.count"] as const;

function findPile(db: MockDb, id: string, field = "pile_id") {
  const pile = db.stockpiles.find((p) => p.id === id);
  if (!pile) throw problem("VALIDATION_ERROR", "No such pile.", [{ field, message: "No such pile" }]);
  return pile;
}

/** Phase 5 of addons-4.md: stockpiles (ADD-46), the guard's trip counts (ADD-49), the wash plant (ADD-47). */
export function stockpileHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/stockpiles", { permission: [...PILE_READERS] }, ({ ctx, url }) => {
      const active = url.searchParams.get("active");
      const items = ctx
        .db()
        .stockpiles.filter((p) => active === null || String(p.active) === active)
        .sort((a, b) => a.name.localeCompare(b.name));
      return ok(paginate(items, url));
    }),

    r.post("/stockpiles", { permission: "shift.plan" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateStockpileRequest, body);
      const name = input.name.trim();
      const taken = db.stockpiles.find((p) => p.active && p.name.toLowerCase() === name.toLowerCase());
      if (taken) throw problem("VALIDATION_ERROR", "That name is taken.", [{ field: "name", message: `${taken.name} is already an active pile` }]);
      const pile = { id: ctx.newId("pile"), name, grade: input.grade, active: true, created_by_name: user.person.name, created_at: ctx.clock().toISOString() };
      db.stockpiles.push(pile);
      return created(pile);
    }),

    r.post("/stockpiles/:id/archive", { permission: "shift.plan" }, ({ ctx, params }) => {
      const pile = ctx.db().stockpiles.find((p) => p.id === params.id);
      if (!pile) throw notFound("Stockpile");
      if (!pile.active) throw problem("SEQUENCE_VIOLATION", "This pile is already archived.");
      pile.active = false;
      return ok(pile);
    }),

    r.get("/stockpiles/summary", { permission: [...PILE_READERS] }, ({ ctx, url }) => {
      const date = url.searchParams.get("date") ?? harareDate(ctx.clock());
      if (!IsoDate.safeParse(date).success) throw problem("VALIDATION_ERROR", "Give the date.", [{ field: "date", message: "YYYY-MM-DD" }]);
      return ok(stockpileSummary(ctx.db(), date));
    }),

    // ADD-49: one tap of "+1 trip" or "Undo last". Comes from the guard's offline outbox (INV-22):
    // the client_id makes a resend harmless; the tap keeps the device's time.
    r.post("/trip-counts", { permission: "trip.count" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateTripCountRequest, body);
      const existing = db.tripCounts.find((t) => t.client_id === input.client_id);
      if (existing) return created(tripView(db, existing));
      const pile = findPile(db, input.pile_id);
      const now = ctx.clock();
      const tapped = Date.parse(input.tapped_at);
      if (tapped > now.getTime() + 5 * 60_000) throw problem("VALIDATION_ERROR", "That time is in the future.", [{ field: "tapped_at", message: "Cannot be in the future" }]);
      if (tapped < Date.parse(harareTime(addDays(harareDate(now), -2), "00:00"))) {
        throw problem("VALIDATION_ERROR", "Too old to count.", [{ field: "tapped_at", message: "More than 2 days ago" }]);
      }
      let reverses: MockTripCount | undefined;
      if (input.kind === "trip") {
        if (!pile.active) throw problem("SEQUENCE_VIOLATION", `${pile.name} is archived: it takes no more trips.`, [{ field: "pile_id", message: "Archived pile" }]);
      } else {
        reverses = db.tripCounts.find((t) => t.client_id === input.reverses_client_id && t.kind === "trip");
        if (!reverses || reverses.counted_by_id !== user.person.id || reverses.pile_id !== pile.id) {
          throw problem("SEQUENCE_VIOLATION", "That trip is not one of yours on this pile.", [{ field: "reverses_client_id", message: "No such trip" }]);
        }
        if (db.tripCounts.some((t) => t.kind === "undo" && t.reverses_id === reverses?.id)) {
          throw problem("SEQUENCE_VIOLATION", "That trip was already undone.", [{ field: "reverses_client_id", message: "Already undone" }]);
        }
      }
      const trip: MockTripCount = {
        id: ctx.newId("trip"),
        client_id: input.client_id,
        pile_id: pile.id,
        kind: input.kind,
        reverses_id: reverses?.id ?? null,
        tapped_at: new Date(tapped).toISOString(),
        recorded_at: now.toISOString(),
        counted_by_name: user.person.name,
        counted_by_id: user.person.id,
      };
      db.tripCounts.push(trip);
      return created(tripView(db, trip));
    }),

    r.get("/trip-counts", { permission: [...PILE_READERS] }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const date = url.searchParams.get("date");
      const pileId = url.searchParams.get("pile_id");
      // A guard sees their own taps; managers see everyone's.
      const own = !user.permissions.includes("production.view") && !user.permissions.includes("shift.plan");
      const items = db.tripCounts
        .filter((t) => (!own || t.counted_by_id === user.person.id) && (date === null || harareDate(new Date(t.tapped_at)) === date) && (pileId === null || t.pile_id === pileId))
        .sort((a, b) => b.tapped_at.localeCompare(a.tapped_at))
        .map((t) => tripView(db, t));
      return ok(paginate(items, url));
    }),

    r.get("/wash-plant-runs", { permission: "production.view" }, ({ ctx, url }) => {
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const items = ctx
        .db()
        .washPlantRuns.filter((w) => (from === null || w.date >= from) && (to === null || w.date <= to))
        .sort((a, b) => b.date.localeCompare(a.date) || b.recorded_at.localeCompare(a.recorded_at));
      return ok(paginate(items, url));
    }),

    // ADD-47: the wash plant's day. Fed and gold are also their own stage records (INV-16).
    r.post("/wash-plant-runs", { permission: "production.record" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateWashPlantRunRequest, body);
      const pile = findPile(db, input.source_pile_id, "source_pile_id");
      const today = harareDate(ctx.clock());
      if (input.date > today) throw problem("VALIDATION_ERROR", "That day has not come yet.", [{ field: "date", message: "Cannot be in the future" }]);
      const missing = [input.tonnes_fed, input.hours_run, input.gold_g].some((v) => v === undefined);
      const reason = input.missing_reason?.trim() || null;
      if (missing && !reason) {
        throw problem("MEASUREMENT_REQUIRED_OR_REASON", "Say why a value was not measured.", [{ field: "missing_reason", message: "Say why a value was not measured" }]);
      }
      const now = ctx.clock().toISOString();
      const run: WashPlantRun = {
        id: ctx.newId("wr"),
        date: input.date,
        source_pile: { id: pile.id, name: pile.name, grade: pile.grade },
        tonnes_fed: input.tonnes_fed ?? null,
        hours_run: input.hours_run ?? null,
        gold_g: input.gold_g ?? null,
        missing_reason: missing ? reason : null,
        note: input.note?.trim() || null,
        recorded_by_name: user.person.name,
        recorded_at: now,
      };
      db.washPlantRuns.push(run);
      const stage = (stageName: MaterialRecord["stage"], quantity: number, unit: MaterialRecord["unit"], linked: string | null): MaterialRecord => ({
        id: ctx.newId("mr"), stage: stageName, quantity, unit, method: "Wash plant log", from_section: null, to_section: "Wash plant",
        linked_from_id: linked, confirmed_by_name: user.person.name, occurred_at: now, reporting_period: input.date,
        pile: stageName === "plant_fed" ? { id: pile.id, name: pile.name } : null, wash_run_id: run.id,
      });
      const fed = input.tonnes_fed === undefined ? null : stage("plant_fed", input.tonnes_fed, "t", null);
      if (fed) db.materialRecords.push(fed);
      if (input.gold_g !== undefined) db.materialRecords.push(stage("gold_recovered", input.gold_g, "g", null));
      return created(run);
    }),
  ];
}
