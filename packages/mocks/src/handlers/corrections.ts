import {
  CorrectionDecision,
  CorrectionDecisionRequest,
  CorrectionValue,
  CreateCorrectionRequest,
  type Correction,
} from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { assertSection, byNewest, canSeeSection, paginate } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import type { AuthedUser, MockDb } from "../types";

/** Correctable records, with the section that owns them (for SECTION_FORBIDDEN). */
function findTarget(db: MockDb, type: string, id: string): { record: Record<string, unknown>; sectionId: string | null } | null {
  switch (type) {
    case "deployment": {
      const d = db.deployments.find((x) => x.id === id);
      return d ? { record: d, sectionId: d.section_id } : null;
    }
    case "deployment_event": {
      const e = db.events.find((x) => x.id === id);
      const d = e && db.deployments.find((x) => x.id === e.deployment_id);
      return e ? { record: e, sectionId: d?.section_id ?? null } : null;
    }
    case "material_record": {
      const m = db.materialRecords.find((x) => x.id === id);
      return m ? { record: m, sectionId: null } : null;
    }
    case "fuel_movement": {
      const f = db.fuelMovements.find((x) => x.id === id);
      return f ? { record: f, sectionId: null } : null;
    }
    case "cost_entry": {
      // ADD-29: amount (a number) and description; applied when the cost is read.
      const c = db.costEntries.find((x) => x.id === id);
      return c ? { record: { amount: Number(c.amount.amount), description: c.description }, sectionId: null } : null;
    }
    default:
      return null;
  }
}

const TARGET_TYPES = ["deployment", "deployment_event", "material_record", "fuel_movement", "cost_entry"];

const EVENT_LABELS: Record<string, string> = {
  released: "Released", departed: "Departed", work_started: "Work started", paused: "Paused", resumed: "Resumed",
  fuel_added: "Fuel added", finished: "Finished", returned: "Returned", cancelled: "Cancelled",
};
const STAGE_LABELS: Record<string, string> = {
  excavated: "Excavated", loaded_to_tipper: "Loaded to tippers", stockpiled: "Stockpiled", plant_fed: "Plant fed", processed: "Processed", gold_recovered: "Gold recovered",
};
const FUEL_LABELS: Record<string, string> = { delivery: "Fuel delivery", issue: "Fuel issue", count_adjustment: "Fuel count" };

/** ADD-09: what the correction is about, in words (mirrors the backend's target_label). */
function targetLabel(db: MockDb, type: string, id: string): string | null {
  switch (type) {
    case "deployment_event": {
      const e = db.events.find((x) => x.id === id);
      const d = e && db.deployments.find((x) => x.id === e.deployment_id);
      return e ? `${d?.primary_equipment.code ?? "Deployment"} · ${EVENT_LABELS[e.kind] ?? e.kind}` : null;
    }
    case "deployment": {
      const d = db.deployments.find((x) => x.id === id);
      return d ? `${d.primary_equipment.code} deployment` : null;
    }
    case "material_record": {
      const m = db.materialRecords.find((x) => x.id === id);
      return m ? `${STAGE_LABELS[m.stage] ?? m.stage} · ${m.quantity} ${m.unit}` : null;
    }
    case "fuel_movement": {
      const f = db.fuelMovements.find((x) => x.id === id);
      if (!f) return null;
      const what = FUEL_LABELS[f.kind] ?? "Fuel";
      return f.equipment_code ? `${what} · ${f.equipment_code}` : what;
    }
    case "cost_entry": {
      const c = db.costEntries.find((x) => x.id === id);
      return c ? `Cost · ${c.description.slice(0, 60)}` : null;
    }
    default:
      return null;
  }
}

/** CQ-51: whether the caller asked for it. */
function forUser(db: MockDb, user: AuthedUser, c: Correction): Correction {
  return { ...c, requested_by_me: db.correctionRequesters[c.id] === user.person.id };
}

function canSeeCorrection(db: MockDb, user: AuthedUser, correction: Correction): boolean {
  if (db.correctionRequesters[correction.id] === user.person.id) return true;
  if (!user.permissions.includes("correction.decide")) return false;
  const target = findTarget(db, correction.target_type, correction.target_id);
  // Site-wide deciders see every section; anyone else only their own (ADD-37: the Site manager is site-wide).
  return !target?.sectionId || canSeeSection(user, target.sectionId);
}

export function correctionHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/corrections", { permission: ["correction.request", "correction.decide"] }, ({ ctx, url, user }) => {
      const db = ctx.db();
      const decision = url.searchParams.get("decision");
      if (decision !== null && !CorrectionDecision.safeParse(decision).success) {
        throw problem("VALIDATION_ERROR", "Unknown decision.", [{ field: "decision", message: "Unknown decision" }]);
      }
      const targetType = url.searchParams.get("target_type");
      const targetId = url.searchParams.get("target_id");
      const items = db.corrections
        .filter((c) => canSeeCorrection(db, user, c))
        .filter((c) => (decision === null || c.decision === decision) && (targetType === null || c.target_type === targetType))
        .filter((c) => targetId === null || c.target_id === targetId)
        .sort(byNewest("requested_at"))
        .map((c) => forUser(db, user, c));
      return ok(paginate(items, url));
    }),

    // INV-21: a correction is a request; the original record is never edited in place.
    r.post("/corrections", { permission: "correction.request" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateCorrectionRequest, body);
      if (!TARGET_TYPES.includes(input.target_type)) {
        throw problem("VALIDATION_ERROR", "This kind of record cannot be corrected here.", [
          { field: "target_type", message: `One of: ${TARGET_TYPES.join(", ")}` },
        ]);
      }
      const target = findTarget(db, input.target_type, input.target_id);
      if (!target) throw problem("VALIDATION_ERROR", "Record not found.", [{ field: "target_id", message: "No such record" }]);
      if (target.sectionId) assertSection(db, user, target.sectionId);
      const current = CorrectionValue.safeParse(target.record[input.field]);
      if (!(input.field in target.record) || !current.success) {
        throw problem("VALIDATION_ERROR", "That field cannot be corrected.", [{ field: "field", message: "Not a correctable field" }]);
      }
      if (
        db.corrections.some(
          (c) => c.decision === "pending" && c.target_id === input.target_id && c.field === input.field,
        )
      ) {
        throw problem("SEQUENCE_VIOLATION", "A correction for this field is already waiting for a decision.");
      }
      const correction: Correction = {
        id: ctx.newId("cor"),
        target_type: input.target_type,
        target_id: input.target_id,
        target_label: targetLabel(db, input.target_type, input.target_id),
        field: input.field,
        old_value: current.data,
        new_value: input.new_value,
        reason: input.reason.trim(),
        requested_by_name: user.person.name,
        requested_at: ctx.clock().toISOString(),
        decision: "pending",
        decided_by_name: null,
        decision_note: null,
      };
      db.corrections.push(correction);
      db.correctionRequesters[correction.id] = user.person.id;
      return created(forUser(db, user, correction));
    }),

    r.post("/corrections/:id/decision", { permission: "correction.decide" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const correction = db.corrections.find((c) => c.id === params.id);
      if (!correction) throw notFound("Correction");
      const target = findTarget(db, correction.target_type, correction.target_id);
      if (target?.sectionId) assertSection(db, user, target.sectionId);
      const input = parseBody(CorrectionDecisionRequest, body);
      // INV-21: a requester cannot approve (or reject) their own request.
      if (db.correctionRequesters[correction.id] === user.person.id) {
        throw problem("FORBIDDEN", "You cannot decide your own correction request. Another approver must decide it.");
      }
      if (correction.decision !== "pending") {
        throw problem("SEQUENCE_VIOLATION", `This correction was already ${correction.decision}.`);
      }
      correction.decision = input.decision;
      correction.decided_by_name = user.person.name;
      correction.decision_note = input.note.trim();
      return ok(forUser(db, user, correction));
    }),
  ];
}
