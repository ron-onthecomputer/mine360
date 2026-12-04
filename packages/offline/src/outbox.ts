import { newIdempotencyKey } from "@mine360/api-client";
import { liveQuery } from "dexie";
import { openOutboxDb, type OutboxDexie, type OutboxEndpoint, type OutboxItem, type OutboxPayloads } from "./outbox-db";
import { SyncEngine, type SyncEngineOptions } from "./sync-engine";

/** Sent items stay listed ("Sent ✓") for this long, then are tidied away. */
export const KEEP_SENT_MS = 7 * 24 * 60 * 60_000;

export interface OutboxOptions extends SyncEngineOptions {
  /** Open an existing database instead (tests). */
  db?: OutboxDexie;
}

/** One user's outbox: their own database plus the engine that sends it. */
export class Outbox {
  readonly db: OutboxDexie;
  readonly engine: SyncEngine;
  private readonly now: () => number;

  constructor(
    readonly tenantId: string,
    readonly userId: string,
    options: OutboxOptions = {},
  ) {
    this.db = options.db ?? openOutboxDb(tenantId, userId);
    this.engine = new SyncEngine(this.db, options);
    this.now = options.now ?? Date.now;
  }

  start(): void {
    this.db.items
      .where("status")
      .equals("sent")
      .and((i) => (i.sentAt ?? 0) < this.now() - KEEP_SENT_MS)
      .delete()
      .catch(() => undefined); // tidy-up only; a closed database is fine
    this.engine.start();
  }

  /** Stops sending and closes the database (sign-out or another user). Items stay on the device. */
  close(): void {
    this.engine.stop();
    this.db.close();
  }

  /**
   * Saves a submission on this device and tries to send it straight away. The Idempotency-Key is
   * created here, once, and reused on every retry (INV-09). Resolves when saved locally.
   */
  async enqueue<E extends OutboxEndpoint>(endpoint: E, payload: OutboxPayloads[E] & { client_id: string }, summary: string): Promise<OutboxItem> {
    const item = {
      id: payload.client_id,
      endpoint,
      payload,
      idempotencyKey: newIdempotencyKey(),
      createdAt: this.now(),
      attempts: 0,
      lastError: null,
      status: "pending",
      nextAttemptAt: 0,
      sentAt: null,
      serverId: null,
      summary,
    } as OutboxItem;
    await this.db.items.add(item);
    void this.engine.syncNow();
    return item;
  }

  /** "Send now" for a waiting item, or "Try again" for a rejected one (same key and payload). */
  async retry(id: string): Promise<void> {
    await this.db.items.where("id").equals(id).and((i) => i.status === "pending" || i.status === "rejected").modify({ status: "pending", nextAttemptAt: 0 });
    await this.engine.syncNow(true);
  }

  /** Removes a rejected or sent item. Waiting items cannot be removed by accident. */
  async remove(id: string): Promise<void> {
    await this.db.items.where("id").equals(id).and((i) => i.status === "rejected" || i.status === "sent").delete();
  }

  /** Live list, newest first. Returns an unsubscribe function. */
  subscribe(listener: (items: OutboxItem[]) => void, onError?: (error: unknown) => void): () => void {
    const subscription = liveQuery(() => this.db.items.orderBy("createdAt").reverse().toArray()).subscribe({
      next: listener,
      error: (error: unknown) => {
        if (error instanceof Error && error.name === "DatabaseClosedError") return; // signed out
        console.error("[offline] Outbox read failed", error);
        onError?.(error);
      },
    });
    return () => subscription.unsubscribe();
  }
}

export { countItems, type OutboxCounts } from "./counts";
