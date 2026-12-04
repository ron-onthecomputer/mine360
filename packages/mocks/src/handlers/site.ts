import { CvObservationStatus, ReviewObservationRequest, type Camera } from "@mine360/schemas";
import type { HttpHandler } from "msw/http";
import { addSeconds } from "../clock";
import { byNewest, paginate } from "../helpers";
import { notFound, parseBody, problem } from "../problems";
import { ok, type Router } from "../route";
import type { MockDb, MockObservation } from "../types";
import { ACTIVE_STATUSES, firstEventAt } from "./deployments";

/** Healthy cameras keep sending frames; stale and offline ones keep their last frame time. */
function cameraView(camera: Camera, now: Date): Camera {
  return camera.health === "ok" ? { ...camera, last_frame_at: addSeconds(now.toISOString(), -5) } : camera;
}

function publicObservation({ deployment_id: _omit, ...observation }: MockObservation) {
  return observation;
}

/** The deployment whose primary machine was out at that moment. */
function deploymentAt(db: MockDb, equipmentCode: string, at: string) {
  return db.deployments.find((d) => {
    if (d.primary_equipment.code !== equipmentCode || d.status === "cancelled") return false;
    const released = firstEventAt(db, d.id, "released");
    const returned = firstEventAt(db, d.id, "returned");
    return released !== undefined && released <= at && (returned === undefined || at <= returned);
  });
}

export function siteHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/geofences", {}, ({ ctx, url }) => ok(paginate(ctx.db().geofences, url))),

    r.get("/cameras", { permission: "camera.view" }, ({ ctx, url }) =>
      ok(paginate(ctx.db().cameras.map((c) => cameraView(c, ctx.clock())), url)),
    ),

    r.get("/cv/observations", { permission: ["camera.view", "camera.review"] }, ({ ctx, url }) => {
      const status = url.searchParams.get("status");
      if (status !== null && !CvObservationStatus.safeParse(status).success) {
        throw problem("VALIDATION_ERROR", "Unknown status.", [{ field: "status", message: "Unknown status" }]);
      }
      const db = ctx.db();
      // CONTRACT-PROPOSAL (CQ-38): slow=true keeps scoop cycles slower than the machine's normal cycle.
      const slow = url.searchParams.get("slow") === "true";
      const normalCycle = (deploymentId: string | null) =>
        db.deployments.find((d) => d.id === deploymentId)?.snapshot.normal_cycle_s ?? null;
      const isSlow = (o: (typeof db.observations)[number]) => {
        const normal = normalCycle(o.deployment_id);
        return o.kind === "scoop_cycle" && o.cycle_duration_s != null && normal != null && o.cycle_duration_s > normal * (1 + db.settings.operating_rules.slow_cycle_threshold_pct / 100);
      };
      const items = db.observations
        .filter((o) => (status === null || o.status === status) && (!slow || isSlow(o)))
        .sort(byNewest("observed_at"))
        .map(publicObservation);
      return ok(paginate(items, url));
    }),

    r.post("/cv/observations/:id/review", { permission: "camera.review" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const observation = db.observations.find((o) => o.id === params.id);
      if (!observation) throw notFound("Observation");
      const input = parseBody(ReviewObservationRequest, body);
      if (observation.status !== "needs_review") {
        throw problem("SEQUENCE_VIOLATION", `This observation was already ${observation.status}.`);
      }
      if (input.equipment_id) {
        const machine = db.equipment.find((e) => e.id === input.equipment_id);
        if (!machine) throw problem("VALIDATION_ERROR", "No such machine.", [{ field: "equipment_id", message: "No such machine" }]);
        observation.equipment_code = machine.code;
      }
      if (input.decision === "accepted" && !observation.equipment_code && observation.kind !== "unknown_motion") {
        throw problem("VALIDATION_ERROR", "Choose the machine before accepting.", [
          { field: "equipment_id", message: "Choose the machine" },
        ]);
      }
      observation.status = input.decision;
      if (input.decision === "accepted" && observation.equipment_code) {
        const deployment = deploymentAt(db, observation.equipment_code, observation.observed_at);
        observation.deployment_id = deployment?.id ?? null;
        // An accepted gate observation becomes a camera-sourced time beside any others (INV-02).
        const kind = observation.kind === "departure" ? "departed" : observation.kind === "return" ? "returned" : null;
        const allowed =
          deployment &&
          ((kind === "departed" && ACTIVE_STATUSES.includes(deployment.status)) ||
            (kind === "returned" && (deployment.status === "finished" || deployment.status === "returned")));
        if (deployment && kind && allowed) {
          db.events.push({
            id: ctx.newId("ev"),
            deployment_id: deployment.id,
            kind,
            occurred_at: observation.observed_at,
            recorded_at: ctx.clock().toISOString(),
            source: "camera",
            reported_by_name: null,
            camera_observation_id: observation.id,
            payload: { reviewed_by: user.person.name },
          });
          if (kind === "departed" && deployment.status === "released") deployment.status = "departed";
          if (kind === "returned" && deployment.status === "finished") deployment.status = "returned";
        }
      }
      return ok(publicObservation(observation));
    }),
  ];
}
