import {
  CleanProductionTimeRequest,
  CreateCleanProductionRequest,
  ExplainCleanProductionRequest,
  HandOverCleanProductionRequest,
  IsoDate,
  RecordCleanWeighingRequest,
  SetWashPlantTargetRequest,
  UpdateWashPlantSettingsRequest,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { harareDate } from "../clock";
import { paginate } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { MockDb } from "../types";
import { cleanDifferences, cleanStatus, cleanView, expectedGold, latestWeighing, limitsFor, pileRef, targetView, washPlantDay, type MockCleanProduction } from "../wash-plant";

function findShift(db: MockDb, id: string, field = "shift_id") {
  const shift = db.shifts.find((s) => s.id === id);
  if (!shift) throw problem("VALIDATION_ERROR", "No such shift.", [{ field, message: "No such shift" }]);
  return shift;
}

function findRecord(db: MockDb, id: string) {
  const record = db.cleanProduction.find((c) => c.id === id);
  if (!record) throw notFound("Clean production record");
  return record;
}

const notInFuture = (iso: string, now: Date) => {
  if (Date.parse(iso) > now.getTime() + 5 * 60_000) throw problem("VALIDATION_ERROR", "That time is in the future.", [{ field: "occurred_at", message: "Cannot be in the future" }]);
};

function expectedOf(db: MockDb, record: MockCleanProduction) {
  return expectedGold(
    db,
    record.run_ids.flatMap((id) => {
      const r = db.washPlantRuns.find((run) => run.id === id);
      return r && r.tonnes_fed !== null ? [{ tonnes: r.tonnes_fed, label: r.source_pile.grade, date: r.date }] : [];
    }),
  );
}

/** additions.md Phase 4 (CQ-74): wash plant settings, limits and shift targets (ADD-69); clean production (ADD-70). */
export function washPlantHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/wash-plant/settings", { permission: "production.view" }, ({ ctx }) => ok(ctx.db().washPlantSettings)),

    r.put("/wash-plant/settings", { permission: "shift.target" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(UpdateWashPlantSettingsRequest, body);
      const current = db.washPlantSettings;
      if (input.version !== current.version) {
        throw problem("VERSION_CONFLICT", `Someone changed the wash plant settings since you opened them (${current.updated_by_name ?? "another user"}). Reload and try again.`);
      }
      const { version: _v, ...figures } = input;
      db.washPlantSettings = { ...figures, version: current.version + 1, updated_by_name: user.person.name, updated_at: ctx.clock().toISOString() };
      return ok(db.washPlantSettings);
    }),

    r.get("/wash-plant/limits", { permission: "production.view" }, ({ ctx, url }) => {
      const db = ctx.db();
      const shift = findShift(db, url.searchParams.get("shift_id") ?? "");
      const pileId = url.searchParams.get("pile_id");
      if (pileId && !db.stockpiles.some((p) => p.id === pileId)) throw problem("VALIDATION_ERROR", "No such pile.", [{ field: "pile_id", message: "No such pile" }]);
      return ok(limitsFor(db, shift, pileId));
    }),

    r.get("/wash-plant/day", { permission: "production.view" }, ({ ctx, url }) => {
      const date = url.searchParams.get("date") ?? harareDate(ctx.clock());
      if (!IsoDate.safeParse(date).success) throw problem("VALIDATION_ERROR", "Give the date.", [{ field: "date", message: "YYYY-MM-DD" }]);
      return ok(washPlantDay(ctx.db(), date));
    }),

    // ADD-69: one target per shift; setting it again replaces it (who and when are kept in the record).
    r.put("/wash-plant/targets/:shiftId", { permission: "shift.target" }, ({ ctx, body, params, user }) => {
      const db = ctx.db();
      const shift = findShift(db, params.shiftId ?? "");
      const input = parseBody(SetWashPlantTargetRequest, body);
      const pile = db.stockpiles.find((p) => p.id === input.pile_id);
      if (!pile) throw problem("VALIDATION_ERROR", "No such pile.", [{ field: "pile_id", message: "No such pile" }]);
      if (input.planned_processed_t > input.planned_feed_t) {
        throw problem("VALIDATION_ERROR", "Processed cannot be more than fed.", [{ field: "planned_processed_t", message: "Cannot be more than the planned feed" }]);
      }
      const limits = limitsFor(db, shift, pile.id);
      const note = input.note?.trim() || null;
      if (limits.max_processable_t !== null && input.planned_feed_t > limits.max_processable_t && !note) {
        throw problem("VALIDATION_ERROR", "The target is above the limiting factor.", [
          { field: "note", message: `Above the limit (${limits.max_processable_t} t): say why it is possible` },
        ]);
      }
      const target = {
        shift_id: shift.id,
        date: shift.date,
        pile: pileRef(db, pile.id),
        planned_feed_t: input.planned_feed_t,
        planned_processed_t: input.planned_processed_t,
        note,
        limiting_factor: limits.limiting_factor,
        max_processable_t: limits.max_processable_t,
        set_by_name: user.person.name,
        set_at: ctx.clock().toISOString(),
      };
      db.washPlantTargets = [...db.washPlantTargets.filter((t) => t.shift_id !== shift.id), target];
      return ok(targetView(db, target));
    }),

    r.get("/clean-production", { permission: "production.view" }, ({ ctx, url }) => {
      const db = ctx.db();
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const items = db.cleanProduction
        .filter((c) => (from === null || c.planned_date >= from) && (to === null || c.planned_date <= to))
        .sort((a, b) => b.planned_start_at.localeCompare(a.planned_start_at))
        .map((c) => cleanView(db, c));
      return ok(paginate(items, url));
    }),

    r.get("/clean-production/:id", { permission: "production.view" }, ({ ctx, params }) => ok(cleanView(ctx.db(), findRecord(ctx.db(), params.id ?? "")))),

    r.post("/clean-production", { permission: "production.record" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateCleanProductionRequest, body);
      input.run_ids.forEach((id, i) => {
        if (!db.washPlantRuns.some((w) => w.id === id)) throw problem("VALIDATION_ERROR", "No such wash plant run.", [{ field: `run_ids[${i}]`, message: "No such run" }]);
      });
      const people = input.people_ids.map((id, i) => {
        const person = db.people.find((p) => p.id === id);
        if (!person) throw problem("VALIDATION_ERROR", "No such person.", [{ field: `people_ids[${i}]`, message: "No such person" }]);
        return { id: person.id, name: person.name };
      });
      const record: MockCleanProduction = {
        id: ctx.newId("cp"),
        planned_date: input.planned_date,
        planned_start_at: input.planned_start_at,
        people,
        run_ids: [...new Set(input.run_ids)],
        source_material: input.source_material?.trim() || null,
        started_at: null,
        finished_at: null,
        interruptions: null,
        weighings: [],
        handover: null,
        explanation: null,
        planned_by_name: user.person.name,
        created_at: ctx.clock().toISOString(),
      };
      db.cleanProduction.push(record);
      return created(cleanView(db, record));
    }),

    r.post("/clean-production/:id/start", { permission: "production.record" }, ({ ctx, body, params }) => {
      const db = ctx.db();
      const record = findRecord(db, params.id ?? "");
      const input = parseBody(CleanProductionTimeRequest, body);
      if (cleanStatus(record) !== "planned") throw problem("SEQUENCE_VIOLATION", "It has already started.", [{ field: "occurred_at", message: "Already started" }]);
      notInFuture(input.occurred_at, ctx.clock());
      record.started_at = new Date(input.occurred_at).toISOString();
      return ok(cleanView(db, record));
    }),

    r.post("/clean-production/:id/finish", { permission: "production.record" }, ({ ctx, body, params }) => {
      const db = ctx.db();
      const record = findRecord(db, params.id ?? "");
      const input = parseBody(CleanProductionTimeRequest, body);
      if (cleanStatus(record) !== "in_progress") throw problem("SEQUENCE_VIOLATION", "Start it before finishing.", [{ field: "occurred_at", message: "Not in progress" }]);
      notInFuture(input.occurred_at, ctx.clock());
      if (record.started_at && Date.parse(input.occurred_at) < Date.parse(record.started_at)) {
        throw problem("SEQUENCE_VIOLATION", "The finish is before the start.", [{ field: "occurred_at", message: "Cannot be before the start" }]);
      }
      record.finished_at = new Date(input.occurred_at).toISOString();
      record.interruptions = input.interruptions?.trim() || null;
      return ok(cleanView(db, record));
    }),

    r.post("/clean-production/:id/weighings", { permission: "production.record" }, ({ ctx, body, params, user }) => {
      const db = ctx.db();
      const record = findRecord(db, params.id ?? "");
      const input = parseBody(RecordCleanWeighingRequest, body);
      const status = cleanStatus(record);
      if (status === "planned" || status === "handed_over") {
        throw problem("SEQUENCE_VIOLATION", status === "planned" ? "Start it before weighing." : "It was handed over: nothing more is weighed.", [{ field: "kind", message: "Not now" }]);
      }
      if (input.kind === "concentrate" && !input.place?.trim()) throw problem("VALIDATION_ERROR", "Say where it was weighed.", [{ field: "place", message: "Say where the concentrate was weighed" }]);
      record.weighings.push({
        id: ctx.newId("cw"),
        kind: input.kind,
        quantity: input.quantity,
        unit: input.kind === "concentrate" ? "kg" : "g",
        method: input.method.trim(),
        place: input.place?.trim() || null,
        evidence: input.evidence?.trim() || null,
        weighed_by_name: user.person.name,
        weighed_by_id: user.person.id,
        weighed_at: ctx.clock().toISOString(),
        verified_by_name: null,
        verified_at: null,
      });
      return created(cleanView(db, record));
    }),

    // ADD-70: a different person verifies. A verified gold weighing feeds the gold_recovered stage when
    // the linked runs carry no gold figure of their own (never counted twice, INV-16).
    r.post("/clean-production/:id/weighings/:wid/verify", { permission: "production.record" }, ({ ctx, params, user }) => {
      const db = ctx.db();
      const record = findRecord(db, params.id ?? "");
      const weighing = record.weighings.find((w) => w.id === params.wid);
      if (!weighing) throw notFound("Weighing");
      if (weighing.weighed_by_id === user.person.id) throw problem("FORBIDDEN", "You weighed it: a different person verifies.");
      if (weighing.verified_at) throw problem("SEQUENCE_VIOLATION", "Already verified.");
      const now = ctx.clock().toISOString();
      weighing.verified_by_name = user.person.name;
      weighing.verified_at = now;
      const runs = record.run_ids.map((id) => db.washPlantRuns.find((w) => w.id === id));
      if (weighing.kind === "gold_recovered" && runs.every((run) => run && run.gold_g === null)) {
        db.materialRecords.push({
          id: ctx.newId("mr"), stage: "gold_recovered", quantity: weighing.quantity, unit: "g",
          method: `Clean production: ${weighing.method}, verified by ${user.person.name}`, from_section: null, to_section: null,
          linked_from_id: null, confirmed_by_name: user.person.name, occurred_at: now, reporting_period: record.planned_date, pile: null, wash_run_id: null,
        });
      }
      return ok(cleanView(db, record));
    }),

    r.post("/clean-production/:id/explanation", { permission: "production.record" }, ({ ctx, body, params }) => {
      const db = ctx.db();
      const record = findRecord(db, params.id ?? "");
      const input = parseBody(ExplainCleanProductionRequest, body);
      if (record.handover) throw problem("SEQUENCE_VIOLATION", "It was handed over already.");
      if (cleanDifferences(expectedOf(db, record), record).length === 0) throw problem("SEQUENCE_VIOLATION", "There is no difference to explain.");
      record.explanation = input.explanation.trim();
      return ok(cleanView(db, record));
    }),

    r.post("/clean-production/:id/handover", { permission: "production.record" }, ({ ctx, body, params, user }) => {
      const db = ctx.db();
      const record = findRecord(db, params.id ?? "");
      const input = parseBody(HandOverCleanProductionRequest, body);
      if (cleanStatus(record) !== "finished") throw problem("SEQUENCE_VIOLATION", record.handover ? "Already handed over." : "Finish it before the handover.");
      for (const kind of ["gold_recovered", "cleaned_gold"] as const) {
        const w = latestWeighing(record, kind);
        if (!w?.verified_at) throw problem("SEQUENCE_VIOLATION", `The ${kind === "gold_recovered" ? "gold recovered" : "cleaned gold"} weighing must be recorded and verified first.`);
      }
      if (cleanDifferences(expectedOf(db, record), record).length > 0 && !record.explanation) throw problem("SEQUENCE_VIOLATION", "Explain the difference before the handover.");
      const receiver = db.people.find((p) => p.id === input.received_by_id);
      if (!receiver) throw problem("VALIDATION_ERROR", "No such person.", [{ field: "received_by_id", message: "No such person" }]);
      if (receiver.id === user.person.id) throw problem("VALIDATION_ERROR", "A different person receives it.", [{ field: "received_by_id", message: "Not yourself" }]);
      notInFuture(input.occurred_at, ctx.clock());
      if (record.finished_at && Date.parse(input.occurred_at) < Date.parse(record.finished_at)) {
        throw problem("SEQUENCE_VIOLATION", "The handover is before the finish.", [{ field: "occurred_at", message: "Cannot be before the finish" }]);
      }
      record.handover = { released_by_name: user.person.name, received_by: { id: receiver.id, name: receiver.name }, handed_at: new Date(input.occurred_at).toISOString(), destination: input.destination.trim() };
      return ok(cleanView(db, record));
    }),
  ];
}
