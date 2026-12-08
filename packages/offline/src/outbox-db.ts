/**
 * The offline outbox (INV-22): one IndexedDB database per user and tenant, so another person
 * signing in on the same phone never sees or sends someone else's reports.
 */
import type { CreateDelayNoteRequest, CreateProblemReportRequest, CreateTripCountRequest } from "@mine360/schemas";
import { Dexie, type EntityTable } from "dexie";

/**
 * Only these submissions may wait offline (INV-22): problem reports, delay notes and, since ADD-49,
 * the gate guard's trip taps and undos. Everything else needs the server (INV-23).
 */
export interface OutboxPayloads {
  "problem-reports": CreateProblemReportRequest;
  "delay-notes": CreateDelayNoteRequest;
  "trip-counts": CreateTripCountRequest;
}
export type OutboxEndpoint = keyof OutboxPayloads;
export const OUTBOX_ENDPOINTS = ["problem-reports", "delay-notes", "trip-counts"] as const satisfies readonly OutboxEndpoint[];

/** Items of these kinds are sent strictly in order: an undo never overtakes the tap it reverses. */
export const ORDERED_ENDPOINTS: readonly OutboxEndpoint[] = ["trip-counts"];

/**
 * pending: waiting to send (also after a failed attempt that may succeed later).
 * sending: a request is in flight. sent: the server answered 2xx ("Sent ✓").
 * rejected: the server refused it (4xx other than 408/429) — needs attention.
 */
export type OutboxStatus = "pending" | "sending" | "sent" | "rejected";

interface OutboxItemBase<E extends OutboxEndpoint> {
  /** Same as the payload's client_id (uuid v7). */
  id: string;
  endpoint: E;
  payload: OutboxPayloads[E];
  /** Created once when the user submits; reused on every retry (INV-09). */
  idempotencyKey: string;
  /** ms since epoch. */
  createdAt: number;
  attempts: number;
  lastError: string | null;
  status: OutboxStatus;
  /** Earliest time of the next attempt (ms since epoch), for backoff. */
  nextAttemptAt: number;
  /** When the server accepted it (ms since epoch). */
  sentAt: number | null;
  /** Server id from the receipt. */
  serverId: string | null;
  /** One line for lists, e.g. the first words of the description. */
  summary: string;
}

export type OutboxItem = { [E in OutboxEndpoint]: OutboxItemBase<E> }[OutboxEndpoint];

export function outboxDatabaseName(tenantId: string, userId: string): string {
  return `mine360-outbox-${tenantId}-${userId}`;
}

export type OutboxDexie = Dexie & { items: EntityTable<OutboxItem, "id"> };

export function openOutboxDb(tenantId: string, userId: string): OutboxDexie {
  const db = new Dexie(outboxDatabaseName(tenantId, userId)) as OutboxDexie;
  db.version(1).stores({ items: "&id, status, createdAt, nextAttemptAt" });
  return db;
}
