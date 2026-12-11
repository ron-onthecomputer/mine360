import { addSeconds, harareDayBounds } from "./clock";
import type { MockDb, MockObservation } from "./types";

/**
 * Mock scenarios (mocks only).
 * - "riverbed": the seeded example day, with the client's shift already played out (default).
 * - "fresh-day": the same site, people, machines and history, but nothing planned or recorded yet
 *   today, so the client's shift story can be played live (E2E, demos). Its simulated cameras
 *   follow the client's example: EX 01 leaves the gate 18 min after release, and the scoop camera
 *   sees 230 bucket cycles over the working time.
 */
export const MOCK_SCENARIOS = ["riverbed", "fresh-day"] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

export const isMockScenario = (value: unknown): value is MockScenario => MOCK_SCENARIOS.includes(value as MockScenario);

/** Scripted behaviour of the simulated camera feed (INV-25: always labelled simulated). */
export interface CameraScript {
  /** Minutes after release when the gate camera sees the machine leave, by machine code. */
  gateDepartureAfterMin: Record<string, number>;
  /** Accepted bucket cycles the scoop camera reports over the working time, by machine code. */
  scoopCycles: Record<string, number>;
}

/** Removes everything recorded today, so the day can be played from the start. */
export function toFreshDay(db: MockDb): MockDb {
  const { from } = harareDayBounds(db.today);
  const isToday = (iso: string | null | undefined) => !!iso && iso >= from;
  const todayShift = db.shifts.find((s) => s.date === db.today)?.id;
  const removedDeployments = new Set(db.deployments.filter((d) => d.shift_id === todayShift).map((d) => d.id));
  const removedEvents = new Set(db.events.filter((e) => removedDeployments.has(e.deployment_id)).map((e) => e.id));
  const removedMovements = db.fuelMovements.filter((m) => isToday(m.occurred_at));
  const removedRecords = new Set(db.materialRecords.filter((m) => isToday(m.occurred_at)).map((m) => m.id));
  const removedCash = new Set(db.cashRequests.filter((c) => isToday(c.events[0]?.occurred_at)).map((c) => c.id));
  const removedTargets = new Set([...removedDeployments, ...removedEvents, ...removedRecords, ...removedMovements.map((m) => m.id)]);
  const issuedToday = (tankId: string) => removedMovements.filter((m) => m.tank_id === tankId && m.kind === "issue").reduce((s, m) => s + m.litres, 0);

  return {
    ...db,
    scenario: "fresh-day",
    cameraScript: { gateDepartureAfterMin: { "EX 01": 18 }, scoopCycles: { "EX 01": 230 } },
    shifts: db.shifts.filter((s) => s.id !== todayShift),
    attendance: db.attendance.filter((a) => a.shift_id !== todayShift),
    clockEvents: db.clockEvents.filter((c) => !isToday(c.occurred_at)),
    deployments: db.deployments.filter((d) => !removedDeployments.has(d.id)),
    events: db.events.filter((e) => !removedEvents.has(e.id)),
    pauses: db.pauses.filter((p) => !removedDeployments.has(p.deployment_id)),
    measurements: Object.fromEntries(Object.entries(db.measurements).filter(([id]) => !removedDeployments.has(id))),
    observations: db.observations.filter((o) => !isToday(o.observed_at) && !(o.deployment_id && removedDeployments.has(o.deployment_id))),
    // Cameras that were healthy keep sending frames; the stale/offline ones last sent before today.
    cameras: db.cameras.map((c) => (c.health === "ok" || !isToday(c.last_frame_at) ? c : { ...c, last_frame_at: addSeconds(from, -6 * 3600) })),
    fuelMovements: db.fuelMovements.filter((m) => !isToday(m.occurred_at)),
    fuelTanks: db.fuelTanks.map((t) => ({ ...t, book_balance_l: t.book_balance_l + issuedToday(t.id) })),
    cashRequests: db.cashRequests.filter((c) => !removedCash.has(c.id)),
    cashRequesters: Object.fromEntries(Object.entries(db.cashRequesters).filter(([id]) => !removedCash.has(id))),
    materialRecords: db.materialRecords.filter((m) => !removedRecords.has(m.id)),
    corrections: db.corrections.filter((c) => !removedTargets.has(c.target_id) && !isToday(c.requested_at)),
    notifications: db.notifications.filter((n) => !isToday(n.created_at)),
    problemReports: db.problemReports.filter((p) => !isToday(p.occurred_at)),
    delayNotes: db.delayNotes.filter((n) => !isToday(n.occurred_at)),
    fuelRequests: db.fuelRequests.filter((f) => !isToday(f.requested_at)),
    shiftRequests: db.shiftRequests.filter((r) => !isToday(r.requested_at)),
    inspections: db.inspections.filter((i) => !isToday(i.inspected_at)),
    checklists: db.checklists.filter((c) => c.shift_id !== todayShift),
    assignmentConfirmations: Object.fromEntries(Object.entries(db.assignmentConfirmations).filter(([id]) => !removedDeployments.has(id))),
    shiftClosures: db.shiftClosures.filter((c) => c.shift_id !== todayShift),
    // Phase 4: the day's plan was made the evening before and stays; the geologist grades in the morning.
    oreGradings: db.oreGradings.filter((g) => !isToday(g.entered_at)),
    taskPlans: Object.fromEntries(Object.entries(db.taskPlans).filter(([id]) => !removedDeployments.has(id))),
    tripCounts: db.tripCounts.filter((t) => !isToday(t.tapped_at)),
    washPlantRuns: db.washPlantRuns.filter((w) => w.date !== db.today),
    cleanProduction: db.cleanProduction.filter((c) => c.planned_date !== db.today),
  };
}

const GATE_PURPOSE = "base_exit";

/**
 * Plays the scripted simulated cameras up to `now`. Returns true when it added anything.
 * Only acts in a scenario with a camera script; the default seed already holds its observations.
 */
export function runCameraScript(db: MockDb, now: Date, newId: (prefix: string) => string): boolean {
  const script = db.cameraScript;
  if (!script) return false;
  const nowIso = now.toISOString();
  let changed = false;
  const eventsOf = (deploymentId: string, kind: string) =>
    db.events.filter((e) => e.deployment_id === deploymentId && e.kind === kind).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  const gate = db.cameras.find((c) => c.purpose === GATE_PURPOSE && c.health === "ok");

  for (const d of db.deployments) {
    const code = d.primary_equipment.code;

    // Gate camera: the machine leaves the base N minutes after release.
    const delayMin = script.gateDepartureAfterMin[code];
    const released = eventsOf(d.id, "released")[0];
    if (gate && delayMin !== undefined && released && d.status === "released" && !eventsOf(d.id, "departed").some((e) => e.source === "camera")) {
      const at = addSeconds(released.occurred_at, delayMin * 60);
      if (at <= nowIso) {
        const observation: MockObservation = {
          id: newId("obs"), camera_id: gate.id, kind: "departure", observed_at: at, equipment_code: code,
          confidence: 0.93, status: "accepted", cycle_duration_s: null, late: false, simulated: true, deployment_id: d.id,
        };
        db.observations.push(observation);
        db.events.push({
          id: newId("ev"), deployment_id: d.id, kind: "departed", occurred_at: at, recorded_at: at, source: "camera",
          reported_by_name: null, camera_observation_id: observation.id, payload: { simulated: true },
        });
        d.status = "departed";
        changed = true;
      }
    }

    // Scoop camera: once work is finished, the cycles it saw over the working time (pauses excluded).
    const cycles = script.scoopCycles[code];
    const scoopCamera = db.cameras.find((c) => c.purpose === "scoop_count" && c.assigned_equipment_code === code);
    const started = eventsOf(d.id, "work_started")[0];
    const finished = eventsOf(d.id, "finished")[0];
    const hasCycles = db.observations.some((o) => o.deployment_id === d.id && o.kind === "scoop_cycle");
    if (cycles && scoopCamera && started && finished && !hasCycles) {
      const spans = workSpans(started.occurred_at, finished.occurred_at, db.pauses.filter((p) => p.deployment_id === d.id));
      const total = spans.reduce((s, [a, b]) => s + (Date.parse(b) - Date.parse(a)) / 1000, 0);
      if (total > 0) {
        const spacing = total / cycles;
        for (let i = 0; i < cycles; i += 1) {
          db.observations.push({
            id: newId("obs"), camera_id: scoopCamera.id, kind: "scoop_cycle", observed_at: atOffset(spans, (i + 0.5) * spacing),
            equipment_code: code, confidence: 0.9, status: "accepted", cycle_duration_s: Math.round(spacing), late: false,
            simulated: true, deployment_id: d.id,
          });
        }
        changed = true;
      }
    }
  }
  return changed;
}

/** Working intervals between start and finish, with pauses cut out. */
function workSpans(start: string, finish: string, pauses: { started_at: string; ended_at: string | null }[]): [string, string][] {
  const spans: [string, string][] = [];
  let cursor = start;
  for (const p of [...pauses].sort((a, b) => a.started_at.localeCompare(b.started_at))) {
    const end = p.ended_at ?? finish;
    if (p.started_at > cursor) spans.push([cursor, p.started_at < finish ? p.started_at : finish]);
    if (end > cursor) cursor = end;
  }
  if (finish > cursor) spans.push([cursor, finish]);
  return spans;
}

/** The instant `offsetS` seconds of working time into the spans. */
function atOffset(spans: [string, string][], offsetS: number): string {
  let rest = offsetS;
  for (const [a, b] of spans) {
    const length = (Date.parse(b) - Date.parse(a)) / 1000;
    if (rest <= length) return new Date(Date.parse(a) + rest * 1000).toISOString();
    rest -= length;
  }
  return spans.at(-1)?.[1] ?? new Date().toISOString();
}
