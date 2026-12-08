import { SetCarryCapacityRequest, CreateEquipmentRequest, CreateOperatingProfileRequest, type Deployment, type OperatingProfile, type TrackPoint } from "@mine360/schemas";
import { HttpResponse, type HttpHandler } from "msw/http";
import { computeEstimates } from "../estimates";
import { assertSection, canSeeDeployment, paginate, periodFilter, periodOrToday } from "../helpers";
import { isSiteWide } from "../auth";
import { notFound, parseBody, problem } from "../problems";
import { created, ok, type Router } from "../route";
import { PLACES } from "../seed";
import type { MockDb, MockEquipment } from "../types";
import { departureSources, firstEventAt, harareClock } from "./deployments";

/** CQ-52: the section is on the wire now (supervisors see their own machines). */
export function publicEquipment(equipment: MockEquipment) {
  return { ...equipment };
}

function findEquipment(db: MockDb, id: string): MockEquipment {
  const machine = db.equipment.find((e) => e.id === id);
  if (!machine) throw notFound("Machine");
  return machine;
}

/* ------------------------------------------------------------------------------------------ */
/* Synthetic GPS track: base camp → pit, work in the pit (trucks shuttle to the wash plant),    */
/* pit → base camp, from the deployment's recorded times.                                       */
/* ------------------------------------------------------------------------------------------ */

type Point = { lat: number; lon: number };
const lerp = (a: Point, b: Point, f: number): Point => ({ lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f });
const fraction = (t: number, from: string, to: string) =>
  Math.min(1, Math.max(0, (t - Date.parse(from)) / Math.max(1, Date.parse(to) - Date.parse(from))));

function positionAt(db: MockDb, machine: MockEquipment, t: number): Point {
  const parked: Point = PLACES.fuelBay;
  const deployment = db.deployments
    .filter((d) => d.primary_equipment.id === machine.id || d.support_equipment.some((s) => s.id === machine.id))
    .filter((d) => {
      const released = firstEventAt(db, d.id, "released");
      return released !== undefined && Date.parse(released) <= t;
    })
    .sort((a, b) => b.planned_start_at.localeCompare(a.planned_start_at))[0];
  if (!deployment) return parked;
  const pit: Point = deployment.section_id === "sec_south" ? PLACES.southPit : PLACES.northPit;
  const at = (kind: Parameters<typeof firstEventAt>[2]) => firstEventAt(db, deployment.id, kind);
  const departed = at("departed");
  const started = at("work_started");
  const finished = at("finished");
  const returned = at("returned");
  if (!departed || t < Date.parse(departed)) return parked;
  if (returned && t >= Date.parse(returned)) return parked;
  if (finished && t >= Date.parse(finished)) {
    return returned ? lerp(pit, PLACES.baseCamp, fraction(t, finished, returned)) : pit;
  }
  if (!started || t < Date.parse(started)) {
    return started ? lerp(PLACES.baseCamp, pit, fraction(t, departed, started)) : PLACES.baseCamp;
  }
  if (machine.category === "tipper") {
    // 20-minute haul cycle pit ↔ wash plant.
    const phase = ((t - Date.parse(started)) / (20 * 60_000)) % 1;
    return lerp(pit, PLACES.washPlant, phase < 0.5 ? phase * 2 : (1 - phase) * 2);
  }
  const wobble = (t / 60_000) % (2 * Math.PI);
  return { lat: pit.lat + Math.sin(wobble) * 0.0004, lon: pit.lon + Math.cos(wobble) * 0.0004 };
}

/* ------------------------------------------------------------------------------------------ */
/* CSV (INV-26: the first rows state the period and the record limit)                          */
/* ------------------------------------------------------------------------------------------ */

const REPORT_LIMIT = 200;

function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const harareStamp = (iso: string) => new Date(Date.parse(iso) + 2 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");

function reportRow(db: MockDb, d: Deployment, now: Date): (string | number | null)[] {
  const est = computeEstimates(db, d, now);
  const at = (kind: Parameters<typeof firstEventAt>[2]) => {
    const iso = firstEventAt(db, d.id, kind);
    return iso ? harareClock(iso) : "";
  };
  const measurement = db.measurements[d.id];
  const measured =
    est.output.measured_t.value !== null
      ? est.output.measured_t.value
      : measurement
        ? `Not measured — ${measurement.reason_if_missing ?? ""}`
        : "";
  const camera = est.output.camera_estimate_t;
  return [
    harareStamp(d.planned_start_at).slice(0, 10),
    d.primary_equipment.code,
    d.operator.name,
    db.sections.find((s) => s.id === d.section_id)?.name ?? d.section_id,
    d.status,
    at("released"),
    at("departed"),
    departureSources(db, d.id),
    at("work_started"),
    at("finished"),
    at("returned"),
    est.output.expected_t.value,
    camera.value === null ? "" : `${camera.value}${camera.simulated ? " (simulated)" : ""}`,
    measured,
    est.fuel.total_l.value,
    d.fuel_at_release_l,
  ];
}

export function equipmentHandlers(r: Router): HttpHandler[] {
  return [
    r.get("/equipment", { permission: ["equipment.view", "deployment.release"] }, ({ ctx, url }) =>
      ok(paginate([...ctx.db().equipment].sort((a, b) => a.code.localeCompare(b.code)).map(publicEquipment), url)),
    ),

    // ADD-23: the PM or a supervisor registers a machine; a supervisor's starts in their section.
    r.post("/equipment", { permission: "equipment.add" }, ({ ctx, body, user }) => {
      const db = ctx.db();
      const input = parseBody(CreateEquipmentRequest, body);
      // Every machine belongs to a section; a supervisor's defaults to their own.
      const sectionId = input.section_id ?? (isSiteWide(user.person) ? undefined : user.person.section_ids[0]);
      if (!sectionId) throw problem("VALIDATION_ERROR", "Choose a section.", [{ field: "section_id", message: "Choose a section" }]);
      if (!db.sections.some((s) => s.id === sectionId)) throw problem("VALIDATION_ERROR", "Unknown section.", [{ field: "section_id", message: "No such section" }]);
      assertSection(db, user, sectionId);
      const code = input.code.toUpperCase().split(/\s+/).filter(Boolean).join(" ");
      if (db.equipment.some((e) => e.code === code)) {
        throw problem("VALIDATION_ERROR", "That code is taken.", [{ field: "code", message: `${code} is already in the register` }]);
      }
      // ADD-50: a tipper's designed carry capacity is recorded when it is registered.
      if (input.category === "tipper" && input.designed_capacity_t === undefined) {
        throw problem("VALIDATION_ERROR", "Enter the tipper's designed capacity.", [{ field: "designed_capacity_t", message: "Enter how many tonnes a full load carries" }]);
      }
      const machine: MockEquipment = {
        id: ctx.newId("eq"), code, category: input.category, make_model: input.make_model?.trim() || null,
        tank_capacity_l: input.tank_capacity_l, status: "available", version: 1, section_id: sectionId,
        fuel_type: input.fuel_type ?? "diesel", designed_capacity_t: input.designed_capacity_t ?? null,
      };
      db.equipment.push(machine);
      if (!user.permissions.includes("equipment.register.edit")) {
        db.notifications.unshift({
          id: ctx.newId("ntf"), kind: "equipment_registered", title: `${user.person.name} registered ${code}`,
          body: `${input.category}, ${input.tank_capacity_l} L tank.`, severity: "info", link: "/equipment/register",
          created_at: ctx.clock().toISOString(), acked_at: null,
        });
      }
      return created(publicEquipment(machine));
    }),

    // ADD-50: an existing tipper's designed carry capacity (the register is the Site manager's, INV-04).
    r.post("/equipment/:id/carry-capacity", { permission: "equipment.register.edit" }, ({ ctx, params, body }) => {
      const machine = findEquipment(ctx.db(), params.id ?? "");
      const input = parseBody(SetCarryCapacityRequest, body);
      if (machine.category !== "tipper") {
        throw problem("VALIDATION_ERROR", "Only tippers have a carry capacity.", [{ field: "designed_capacity_t", message: "Only for tippers" }]);
      }
      machine.designed_capacity_t = input.designed_capacity_t;
      machine.version += 1;
      return ok(publicEquipment(machine));
    }),

    r.get("/equipment/:id", { permission: ["equipment.view", "deployment.release"] }, ({ ctx, params }) =>
      ok(publicEquipment(findEquipment(ctx.db(), params.id ?? ""))),
    ),

    r.get("/equipment/:id/operating-profiles", { permission: "equipment.view" }, ({ ctx, params, url }) => {
      const machine = findEquipment(ctx.db(), params.id ?? "");
      const items = ctx.db().profiles
        .filter((p) => p.equipment_id === machine.id)
        .sort((a, b) => b.valid_from.localeCompare(a.valid_from));
      return ok(paginate(items, url));
    }),

    r.post("/equipment/:id/operating-profiles", { permission: "equipment.operating_profile.edit" }, ({ ctx, params, body, user }) => {
      const db = ctx.db();
      const machine = findEquipment(db, params.id ?? "");
      assertSection(db, user, machine.section_id);
      const input = parseBody(CreateOperatingProfileRequest, body);
      // INV-04: the tank size belongs to the machine register; only the PM changes it there.
      if (input.tank_capacity_l !== machine.tank_capacity_l) {
        throw problem(
          "TANK_MISMATCH",
          `The machine register says ${machine.code} has a ${machine.tank_capacity_l} L tank. A Site manager must resolve this in the register.`,
          [{ field: "tank_capacity_l", message: `Register says ${machine.tank_capacity_l} L` }],
        );
      }
      const profile: OperatingProfile = {
        ...input,
        bucket_size_m3: input.bucket_size_m3 ?? null,
        typical_fill_pct: input.typical_fill_pct ?? null,
        normal_cycle_s: input.normal_cycle_s ?? null,
        material_density_t_per_m3: input.material_density_t_per_m3 ?? null,
        id: ctx.newId("op"),
        equipment_id: machine.id,
        checked_by_name: user.person.name,
        created_at: ctx.clock().toISOString(),
      };
      db.profiles.push(profile);
      return created(profile);
    }),

    r.get("/equipment/:id/track", { permission: ["map.view", "deployment.view"] }, ({ ctx, params, url, user }) => {
      const db = ctx.db();
      const simulated = ctx.gps?.has(params.id ?? "") ?? false;
      // Generated stress-test vehicles (VITE_SIM_VEHICLES) exist only in the simulator.
      const machine = simulated ? db.equipment.find((e) => e.id === params.id) : findEquipment(db, params.id ?? "");
      if (user.person.role === "employee" && machine) {
        const mine = db.deployments.some((d) => d.primary_equipment.id === machine.id && canSeeDeployment(user, d));
        if (!mine) throw problem("FORBIDDEN", "You can only see the track of your own machine.");
      }
      periodFilter(url); // validates from/to
      const now = ctx.clock().getTime();
      const to = Math.min(now, url.searchParams.get("to") ? Date.parse(url.searchParams.get("to") ?? "") : now);
      const from = url.searchParams.get("from") ? Date.parse(url.searchParams.get("from") ?? "") : to - 15 * 60_000;
      const step = Math.max(30_000, Math.ceil((to - from) / 2000 / 30_000) * 30_000); // ≤ 2000 points
      // Mock mode with the GPS simulator: the trail follows the same routes as the live feed.
      const simulatedTrack = ctx.gps?.track(params.id ?? "", from, to, step);
      if (simulatedTrack) return ok(simulatedTrack);
      if (!machine) throw notFound("Machine");
      const points: TrackPoint[] = [];
      for (let t = Math.ceil(from / step) * step; t < to; t += step) {
        const p = positionAt(db, machine, t);
        points.push({ lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6, ts: new Date(t).toISOString() });
      }
      return ok(points);
    }),

    r.get("/reports/equipment", { permission: "report.export" }, ({ ctx, url, user }) => {
      const db = ctx.db();
      if (url.searchParams.get("format") !== "csv") {
        throw problem("VALIDATION_ERROR", "Only format=csv is supported.", [{ field: "format", message: "Use csv" }]);
      }
      const period = periodOrToday(url, db);
      const inPeriod = (iso: string) => Date.parse(iso) >= Date.parse(period.from) && Date.parse(iso) < Date.parse(period.to);
      const all = db.deployments
        .filter((d) => canSeeDeployment(user, d) && inPeriod(d.planned_start_at))
        .sort((a, b) => a.planned_start_at.localeCompare(b.planned_start_at));
      const rows = all.slice(0, REPORT_LIMIT);
      const lines = [
        ["Period (Africa/Harare)", `${harareStamp(period.from)} to ${harareStamp(period.to)} (end excluded)`],
        ["Record limit", `${REPORT_LIMIT} (${rows.length} of ${all.length} records included)`],
        [],
        [
          "Date", "Machine", "Operator", "Section", "Status", "Released", "Departed (first)", "Departure sources",
          "Work started", "Finished", "Returned", "Expected (t)", "Camera estimate (t)", "Measured (t)",
          "Planned fuel (L)", "Fuel at release (L)",
        ],
        ...rows.map((d) => reportRow(db, d, ctx.clock())),
      ];
      const csv = `${lines.map((line) => line.map(csvCell).join(",")).join("\n")}\n`;
      return new HttpResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="equipment-report-${period.from.slice(0, 10)}.csv"`,
        },
      });
    }),
  ];
}
