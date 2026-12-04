import type { DeploymentEvent, DeploymentStatus } from "@mine360/schemas";

export interface NextAction {
  /** What should happen next, in the supervisor's words. */
  label: string;
  /** True when nothing more is expected (returned or cancelled). */
  done: boolean;
}

const NEXT: Record<DeploymentStatus, NextAction> = {
  released: { label: "Record the departure", done: false },
  departed: { label: "Record work start", done: false },
  working: { label: "Pause, record fuel added, or finish", done: false },
  paused: { label: "Resume work", done: false },
  finished: { label: "Record the return to base", done: false },
  returned: { label: "Done: back at base", done: true },
  cancelled: { label: "Cancelled", done: true },
};

/** The next expected lifecycle step for a deployment status (display only; the server enforces order). */
export function nextDeploymentAction(status: DeploymentStatus): NextAction {
  return NEXT[status];
}

/* ------------------------------------------------------------------------------------------ */
/* Recorded times (display grouping only; INV-01)                                             */
/* ------------------------------------------------------------------------------------------ */

export interface PauseSpan {
  pauseId: string | null;
  reason: string | null;
  engineRunning: boolean | null;
  started: DeploymentEvent;
  /** Null while the pause is still open. */
  resumed: DeploymentEvent | null;
}

export interface DeploymentTimes {
  released: DeploymentEvent | null;
  /** Every departure record, earliest first: one per source (camera, GPS, manual…), INV-02. */
  departures: DeploymentEvent[];
  workStarted: DeploymentEvent | null;
  pauses: PauseSpan[];
  finished: DeploymentEvent | null;
  returned: DeploymentEvent[];
  cancelled: DeploymentEvent | null;
}

const byTime = (a: DeploymentEvent, b: DeploymentEvent) => a.occurred_at.localeCompare(b.occurred_at);

/**
 * Groups a deployment's events into its separate times. Released, departed, work started,
 * finished and returned stay separate; nothing is derived from another (INV-01).
 */
export function deploymentTimes(events: readonly DeploymentEvent[]): DeploymentTimes {
  const sorted = [...events].sort(byTime);
  const first = (kind: DeploymentEvent["kind"]) => sorted.find((e) => e.kind === kind) ?? null;
  const pauses: PauseSpan[] = [];
  for (const e of sorted) {
    if (e.kind === "paused") {
      const p = e.payload as { pause_id?: unknown; reason?: unknown; engine_running?: unknown };
      pauses.push({
        pauseId: typeof p.pause_id === "string" ? p.pause_id : null,
        reason: typeof p.reason === "string" ? p.reason : null,
        engineRunning: typeof p.engine_running === "boolean" ? p.engine_running : null,
        started: e,
        resumed: null,
      });
    } else if (e.kind === "resumed") {
      const id = (e.payload as { pause_id?: unknown }).pause_id;
      const open = [...pauses].reverse().find((p) => p.resumed === null && (p.pauseId === null || p.pauseId === id));
      if (open) open.resumed = e;
    }
  }
  return {
    released: first("released"),
    departures: sorted.filter((e) => e.kind === "departed"),
    workStarted: first("work_started"),
    pauses,
    finished: first("finished"),
    returned: sorted.filter((e) => e.kind === "returned"),
    cancelled: first("cancelled"),
  };
}

/** "Camera", "GPS", "Manual · by Farai Ncube", "System" — the same words as SourceBadge. */
export function sourceText(event: Pick<DeploymentEvent, "source" | "reported_by_name">): string {
  if (event.source === "manual") return event.reported_by_name ? `Manual · by ${event.reported_by_name}` : "Manual";
  return { camera: "Camera", gps: "GPS", system: "System" }[event.source];
}
