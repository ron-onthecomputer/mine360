/**
 * Mock version of the backend estimates engine (technical specification §12). Everything is
 * computed from the deployment's frozen snapshot (INV-05). Each figure keeps its own kind, unit
 * and assumptions (INV-11); a missing measurement stays null with its reason (INV-10).
 */
import type { Deployment, DeploymentEstimates, EstimateKind, EstimateValue } from "@mine360/schemas";
import { hoursBetween } from "./clock";
import type { MockDb } from "./types";

/** Rounds away floating-point noise (1.6 × 1.5 = 2.4000000000000004). */
function round(value: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

const fmt = (value: number) => String(round(value));

function estimate(
  kind: EstimateKind,
  value: number | null,
  unit: string,
  assumptions: string[],
  extra: { simulated?: boolean } = {},
): EstimateValue {
  return {
    kind,
    value: value === null ? null : round(value),
    unit,
    assumptions,
    available: value !== null,
    ...(extra.simulated !== undefined ? { simulated: extra.simulated } : {}),
  };
}

/** Hours actually worked between work start and `until`, minus recorded pauses. */
export function workedHours(db: MockDb, deployment: Deployment, workStartedAt: string, until: string): number {
  let hours = hoursBetween(workStartedAt, until);
  for (const pause of db.pauses.filter((p) => p.deployment_id === deployment.id)) {
    const end = pause.ended_at ?? until;
    const from = pause.started_at > workStartedAt ? pause.started_at : workStartedAt;
    const to = end < until ? end : until;
    if (to > from) hours -= hoursBetween(from, to);
  }
  return Math.max(0, hours);
}

export function computeEstimates(db: MockDb, deployment: Deployment, now: Date): DeploymentEstimates {
  const s = deployment.snapshot;
  const source = `figures ${s.id}`;
  const events = db.events.filter((e) => e.deployment_id === deployment.id);
  const firstOf = (kind: string) =>
    events
      .filter((e) => e.kind === kind)
      .map((e) => e.occurred_at)
      .sort()[0];

  /* ------------------------------------------ fuel ---------------------------------------- */
  const km = deployment.one_way_distance_km;
  const travel = 2 * km * s.travel_fuel_l_per_km;
  const working = deployment.planned_working_h * s.working_fuel_l_per_h;
  const idle = deployment.planned_idle_h * s.idle_fuel_l_per_h;
  const total = travel + working + idle;
  const added = events
    .filter((e) => e.kind === "fuel_added")
    .reduce((sum, e) => sum + (typeof e.payload.litres === "number" ? e.payload.litres : 0), 0);
  const remaining = deployment.fuel_at_release_l + added - total;
  const lowFuel = km * s.travel_fuel_l_per_km + s.min_reserve_l;

  const fuel: DeploymentEstimates["fuel"] = {
    travel_l: estimate("expected", travel, "L", [`2 × ${fmt(km)} km × ${fmt(s.travel_fuel_l_per_km)} L/km (${source})`]),
    working_l: estimate("expected", working, "L", [
      `${fmt(deployment.planned_working_h)} h × ${fmt(s.working_fuel_l_per_h)} L/h working (${source})`,
    ]),
    idle_l: estimate("expected", idle, "L", [
      `${fmt(deployment.planned_idle_h)} h × ${fmt(s.idle_fuel_l_per_h)} L/h idle (${source})`,
    ]),
    total_l: estimate("expected", total, "L", ["Travel + working + idle, planned"]),
    remaining_after_return_l: estimate("expected", remaining, "L", [
      `${fmt(deployment.fuel_at_release_l)} L at release (${deployment.fuel_check_method})` +
        (added > 0 ? ` + ${fmt(added)} L added in the field` : "") +
        ` − ${fmt(total)} L planned use`,
      "Estimate: do a physical check before relying on it",
    ]),
    low_fuel_threshold_l: estimate("expected", lowFuel, "L", [
      `${fmt(km)} km × ${fmt(s.travel_fuel_l_per_km)} L/km to return + ${fmt(s.min_reserve_l)} L reserve`,
      `Warn ${fmt(deployment.low_fuel_warning_margin_l)} L earlier`,
    ]),
  };

  /* ----------------------------------------- output --------------------------------------- */
  const hasBucketFigures =
    s.bucket_size_m3 != null && s.typical_fill_pct != null && s.material_density_t_per_m3 != null && s.normal_cycle_s != null;
  const bucketM3 = hasBucketFigures ? (s.bucket_size_m3 ?? 0) * ((s.typical_fill_pct ?? 0) / 100) : null;
  const bucketT = bucketM3 !== null ? bucketM3 * (s.material_density_t_per_m3 ?? 0) : null;
  const expectedScoops =
    hasBucketFigures && s.normal_cycle_s ? Math.round((deployment.planned_working_h * 3600) / s.normal_cycle_s) : null;
  const bucketText =
    bucketT !== null
      ? `${fmt(s.bucket_size_m3 ?? 0)} m³ bucket × ${fmt(s.typical_fill_pct ?? 0)}% fill × ${fmt(s.material_density_t_per_m3 ?? 0)} t/m³ = ${fmt(bucketT)} t per scoop`
      : "";

  const expected =
    expectedScoops !== null && bucketT !== null
      ? estimate("expected", expectedScoops * bucketT, "t", [
          `${fmt(deployment.planned_working_h)} h × 3600 / ${fmt(s.normal_cycle_s ?? 0)} s cycle = ${expectedScoops} scoops`,
          bucketText,
        ])
      : estimate("expected", null, "t", ["No bucket figures for this machine"]);

  const camera = db.cameras.find(
    (c) => c.purpose === "scoop_count" && c.assigned_equipment_code === deployment.primary_equipment.code,
  );
  const workStartedAt = firstOf("work_started");
  const finishedAt = firstOf("finished");
  const accepted = db.observations.filter(
    (o) => o.deployment_id === deployment.id && o.kind === "scoop_cycle" && o.status === "accepted",
  ).length;
  const cameraHealthy = camera?.health === "ok";

  let cameraEstimate: EstimateValue;
  if (!camera) {
    cameraEstimate = estimate("camera_estimate", null, "t", ["No scoop camera on this machine"]);
  } else if (!workStartedAt) {
    cameraEstimate = estimate("camera_estimate", null, "t", ["Work has not started"], { simulated: camera.simulated });
  } else if (bucketT === null) {
    cameraEstimate = estimate("camera_estimate", null, "t", ["No bucket figures for this machine"], { simulated: camera.simulated });
  } else {
    const notes = [`${accepted} accepted cycles × ${fmt(bucketT)} t`, "Estimated from observed cycles, not weighed"];
    if (camera.simulated) notes.push("Simulated camera feed – pilot pending");
    if (!cameraHealthy) notes.push(`Camera is ${camera.health}: cycles after the last frame are not counted`);
    cameraEstimate = estimate("camera_estimate", accepted * bucketT, "t", notes, { simulated: camera.simulated });
  }

  // INV-15: a forecast needs ≥ 5 accepted cycles and a healthy camera, while work is going on.
  let forecast: EstimateValue;
  const forecastBlockers: string[] = [];
  if (deployment.status !== "working" && deployment.status !== "paused") forecastBlockers.push("Only while work is in progress");
  if (!camera) forecastBlockers.push("No scoop camera on this machine");
  else if (!cameraHealthy) forecastBlockers.push(`Camera is ${camera.health}`);
  if (accepted < 5) forecastBlockers.push("Needs at least 5 accepted cycles");
  if (bucketT === null) forecastBlockers.push("No bucket figures for this machine");
  if (forecastBlockers.length > 0 || !workStartedAt || bucketT === null) {
    forecast = estimate("forecast", null, "t", forecastBlockers, { simulated: camera?.simulated });
  } else {
    const elapsed = workedHours(db, deployment, workStartedAt, now.toISOString());
    const ratePerH = elapsed > 0 ? accepted / elapsed : 0;
    const remainingH = Math.max(0, deployment.planned_working_h - elapsed);
    const cycles = accepted + ratePerH * remainingH;
    forecast = estimate(
      "forecast",
      cycles * bucketT,
      "t",
      [
        `${accepted} cycles so far at ${fmt(ratePerH)} per hour`,
        `${fmt(remainingH)} planned working hours left`,
        bucketText,
        "Forecast: an estimate, not a measurement",
      ],
      { simulated: camera?.simulated },
    );
  }

  const measurement = db.measurements[deployment.id];
  let measured: EstimateValue;
  if (!finishedAt || !measurement) {
    measured = estimate("measured", null, "t", ["Not measured yet — work not finished"]);
  } else if (measurement.status !== "measured" || measurement.quantity == null) {
    // INV-10: never 0, never the estimate.
    measured = estimate("measured", null, "t", [`Not measured — ${measurement.reason_if_missing ?? "no reason given"}`]);
  } else if (measurement.unit === "m3") {
    const density = s.material_density_t_per_m3;
    measured =
      density != null
        ? estimate("measured", measurement.quantity * density, "t", [
            `${fmt(measurement.quantity)} m³ measured (${measurement.method ?? "method not given"}) × ${fmt(density)} t/m³`,
          ])
        : estimate("measured", null, "t", [`${fmt(measurement.quantity)} m³ measured; no density to convert to tonnes`]);
  } else {
    measured = estimate("measured", measurement.quantity, "t", [
      `${measurement.method ?? "Method not given"}${measurement.measured_by_name ? `, by ${measurement.measured_by_name}` : ""}`,
    ]);
  }

  return {
    fuel,
    output: {
      expected_t: expected,
      camera_estimate_t: cameraEstimate,
      gps_estimate: estimate("gps_estimate", null, "t", ["GPS output estimate is not built in this MVP"]),
      forecast_t: forecast,
      measured_t: measured,
    },
    scoops: { expected: expectedScoops, accepted: camera ? accepted : null },
  };
}
