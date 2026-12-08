/**
 * Sends the outbox (INV-22). Runs when the device comes online, when the app regains focus and
 * every 30 s. Each item keeps its Idempotency-Key for life, so a resend after a lost response
 * never creates a second report (INV-09). "Sent ✓" only after a 2xx.
 */
import { createDelayNote, createProblemReport, createTripCount, normaliseError, problemMessage } from "@mine360/api-client";
import { ORDERED_ENDPOINTS, type OutboxDexie, type OutboxItem } from "./outbox-db";

export type SendItem = (item: OutboxItem) => Promise<{ id: string }>;

/** The real sender: the item's endpoint with its stored Idempotency-Key. */
export const sendOutboxItem: SendItem = (item) => {
  const options = { idempotencyKey: item.idempotencyKey };
  switch (item.endpoint) {
    case "problem-reports":
      return createProblemReport(item.payload, options);
    case "delay-notes":
      return createDelayNote(item.payload, options);
    case "trip-counts":
      return createTripCount(item.payload, options);
  }
};

export interface SyncBackoff {
  /** Wait after the first failed attempt (ms). Default 5 s. */
  initialMs?: number;
  /** Longest wait (ms). Default 10 min. */
  maxMs?: number;
}

export interface SyncEngineOptions {
  send?: SendItem;
  now?: () => number;
  isOnline?: () => boolean;
  /** Periodic run (ms). Default 30 s. */
  intervalMs?: number;
  backoff?: SyncBackoff;
}

/**
 * Whether a failure may succeed later. No answer, server errors, timeouts (408), rate limits (429)
 * and an expired session (401: the user signs in again) are retried; any other 4xx is a final
 * "Rejected – needs attention".
 */
export function isRetryableFailure(status: number): boolean {
  return status === 0 || status === 401 || status === 408 || status === 429 || status >= 500;
}

export function retryDelay(attempts: number, backoff: SyncBackoff = {}): number {
  const initial = backoff.initialMs ?? 5000;
  const max = backoff.maxMs ?? 10 * 60_000;
  return Math.min(max, initial * 2 ** Math.max(0, attempts - 1));
}

function failureText(error: unknown): string {
  const problem = normaliseError(error);
  if (problem.status === 0) return "No connection to the server";
  const message = problemMessage(problem);
  const fields = problem.fieldErrors.map((f) => f.message).filter(Boolean);
  return [message.detail || message.title, ...fields].filter(Boolean).join(" · ");
}

export class SyncEngine {
  private readonly send: SendItem;
  private readonly now: () => number;
  private readonly isOnline: () => boolean;
  private readonly intervalMs: number;
  private readonly backoff: SyncBackoff;
  private running: Promise<void> | null = null;
  private again = false;
  private stopFns: (() => void)[] = [];
  private stopped = false;

  constructor(
    private readonly db: OutboxDexie,
    options: SyncEngineOptions = {},
  ) {
    this.send = options.send ?? sendOutboxItem;
    this.now = options.now ?? Date.now;
    this.isOnline = options.isOnline ?? (() => typeof navigator === "undefined" || navigator.onLine !== false);
    this.intervalMs = options.intervalMs ?? 30_000;
    this.backoff = options.backoff ?? {};
  }

  /** Starts the triggers: 'online', focus / visible again, and every 30 s. Also runs once now. */
  start(): void {
    this.stopped = false;
    // An app closed mid-send left items "sending": they go back to the queue (same key, so safe).
    this.db.items
      .where("status")
      .equals("sending")
      .modify({ status: "pending" })
      .then(() => this.syncNow(), (error: unknown) => this.report(error));
    const run = () => void this.syncNow();
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    window.addEventListener("online", run);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(run, this.intervalMs);
    this.stopFns = [
      () => window.removeEventListener("online", run),
      () => window.removeEventListener("focus", run),
      () => document.removeEventListener("visibilitychange", onVisible),
      () => clearInterval(timer),
    ];
  }

  stop(): void {
    this.stopped = true;
    for (const fn of this.stopFns) fn();
    this.stopFns = [];
  }

  /**
   * Sends every due item once, oldest first. Single-flight: a call during a run schedules one more
   * run. `force` ignores the backoff wait (the user pressed "Send now").
   */
  syncNow(force = false): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.runOnce(force);
        } while (this.again && !this.stopped);
      } catch (error) {
        // Item rows are untouched by a failed run; the next trigger tries again.
        this.report(error);
      }
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Errors after stop() (the user signed out and the database closed) are expected and ignored. */
  private report(error: unknown): void {
    if (this.stopped || (error instanceof Error && error.name === "DatabaseClosedError")) return;
    console.error("[offline] Outbox sync failed", error);
  }

  private async runOnce(force: boolean): Promise<void> {
    if (this.stopped || !this.isOnline()) return;
    const due = await this.db.items
      .where("status")
      .equals("pending")
      .filter((item) => force || item.nextAttemptAt <= this.now())
      .sortBy("createdAt");
    // ADD-49: ordered kinds wait behind their oldest unsent item, so an undo never reaches the
    // server before the tap it reverses (a tap still backing off blocks the ones after it).
    const waiting = await this.db.items.where("status").anyOf("pending", "sending").sortBy("createdAt");
    const blocked = new Set(ORDERED_ENDPOINTS.filter((e) => {
      const oldest = waiting.find((i) => i.endpoint === e);
      return oldest !== undefined && !due.some((d) => d.id === oldest.id);
    }));

    for (const item of due) {
      if (this.stopped || !this.isOnline()) return;
      if (blocked.has(item.endpoint)) continue;
      // Claim it: another tab or a parallel run must not send it at the same time.
      const claimed = await this.db.transaction("rw", this.db.items, async () => {
        const fresh = await this.db.items.get(item.id);
        if (!fresh || fresh.status !== "pending") return false;
        await this.db.items.update(item.id, { status: "sending" });
        return true;
      });
      if (!claimed) continue;

      const attempts = item.attempts + 1;
      try {
        const receipt = await this.send(item);
        await this.db.items.update(item.id, {
          status: "sent",
          attempts,
          lastError: null,
          sentAt: this.now(),
          serverId: receipt.id,
        });
      } catch (error) {
        const status = normaliseError(error).status;
        const text = failureText(error);
        if (isRetryableFailure(status)) {
          await this.db.items.update(item.id, {
            status: "pending",
            attempts,
            lastError: text,
            nextAttemptAt: this.now() + retryDelay(attempts, this.backoff),
          });
          // No connection: the rest would fail the same way; wait for the next trigger.
          if (status === 0) return;
          if (ORDERED_ENDPOINTS.includes(item.endpoint)) blocked.add(item.endpoint);
        } else {
          await this.db.items.update(item.id, { status: "rejected", attempts, lastError: text });
        }
      }
    }
  }
}
