import { formatHarare, isoToHarareLocal } from "@mine360/domain";
import type { DeploymentEvent, DeploymentStatus } from "@mine360/schemas";

export type LifecycleAction = "depart" | "start" | "pause" | "resume" | "fuel" | "finish" | "return" | "cancel";

/**
 * Valid next actions per status (display only; the server enforces the order and answers
 * SEQUENCE_VIOLATION). Cancel exists only before departure (INV-08).
 */
const ACTIONS: Record<DeploymentStatus, LifecycleAction[]> = {
  released: ["depart", "cancel"],
  departed: ["start", "fuel"],
  working: ["pause", "fuel", "finish"],
  paused: ["resume", "fuel"],
  finished: ["return", "fuel"],
  returned: [],
  cancelled: [],
};

export function availableActions(status: DeploymentStatus): LifecycleAction[] {
  return ACTIONS[status];
}

export const EVENT_LABELS: Record<DeploymentEvent["kind"], string> = {
  released: "Released",
  departed: "Departed",
  work_started: "Work started",
  paused: "Paused",
  resumed: "Resumed",
  fuel_added: "Fuel added",
  finished: "Finished",
  returned: "Returned",
  cancelled: "Cancelled",
  operator_changed: "Operator changed",
};

const byTime = (a: DeploymentEvent, b: DeploymentEvent) => a.occurred_at.localeCompare(b.occurred_at);
const ofKind = (events: DeploymentEvent[], kind: DeploymentEvent["kind"]) => events.filter((e) => e.kind === kind).sort(byTime);
const first = (events: DeploymentEvent[], kind: DeploymentEvent["kind"]) => ofKind(events, kind)[0];
const last = (events: DeploymentEvent[], kind: DeploymentEvent["kind"]) => ofKind(events, kind).at(-1);

/** The pause that has not been ended yet (its id comes from the "paused" event payload). */
export function openPause(events: DeploymentEvent[]): { pauseId: string; startedAt: string } | null {
  const ended = new Set(ofKind(events, "resumed").map((e) => e.payload.pause_id));
  const open = ofKind(events, "paused")
    .reverse()
    .find((e) => typeof e.payload.pause_id === "string" && !ended.has(e.payload.pause_id));
  return open ? { pauseId: String(open.payload.pause_id), startedAt: open.occurred_at } : null;
}

export interface OrderContext {
  not_before?: string;
  not_before_label?: string;
}

function after(event: DeploymentEvent | undefined, label: string): OrderContext {
  return event ? { not_before: isoToHarareLocal(event.occurred_at), not_before_label: `${label} (${formatHarare(event.occurred_at)})` } : {};
}

/** The exact instant of the event an action must not precede (see `atOrAfter`). */
export function notBeforeInstant(action: LifecycleAction, events: DeploymentEvent[]): string | undefined {
  return reference(action, events)?.event?.occurred_at;
}

/**
 * Forms pick times to the minute, the server stores exact instants. A time in the same minute as
 * the previous step (e.g. released 10:03:27, departed "10:03") is sent as that step's instant, so
 * it is not rejected as being before it.
 */
export function atOrAfter(iso: string, earlierIso: string | undefined): string {
  if (!earlierIso || iso >= earlierIso) return iso;
  return isoToHarareLocal(iso) === isoToHarareLocal(earlierIso) ? earlierIso : iso;
}

/** The later of two events. */
function latest(a: DeploymentEvent | undefined, b: DeploymentEvent | undefined) {
  if (!a) return b;
  if (!b) return a;
  return a.occurred_at >= b.occurred_at ? a : b;
}

/** The recorded step an action must not precede (INV-07), with its name for messages. */
function reference(action: LifecycleAction, events: DeploymentEvent[]): { event: DeploymentEvent | undefined; label: string } | null {
  switch (action) {
    case "depart":
      return { event: first(events, "released"), label: "release" };
    case "start":
    case "fuel":
      return { event: first(events, "departed"), label: "departure" };
    case "pause":
    case "finish": {
      const event = latest(first(events, "work_started"), last(events, "resumed"));
      return { event, label: event?.kind === "resumed" ? "last resume" : "work start" };
    }
    case "resume":
      return { event: last(events, "paused"), label: "pause" };
    case "return":
      return { event: first(events, "finished"), label: "finish" };
    case "cancel":
      return null;
  }
}

/** The earliest allowed time for an action's form, from the recorded times (INV-07). */
export function orderContext(action: LifecycleAction, events: DeploymentEvent[]): OrderContext {
  const ref = reference(action, events);
  return ref ? after(ref.event, ref.label) : {};
}

/** Release → first departure summary: "Released 07:00 · Departed 07:18 (Camera) · gap 18 min". */
export function departureSummary(events: DeploymentEvent[]) {
  const released = first(events, "released");
  const departures = ofKind(events, "departed");
  return { released, departures };
}
