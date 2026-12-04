import type { OutboxItem } from "./outbox-db";

export interface OutboxCounts {
  /** Waiting to send (pending + sending). */
  waiting: number;
  rejected: number;
  sent: number;
}

export function countItems(items: readonly OutboxItem[]): OutboxCounts {
  let waiting = 0;
  let rejected = 0;
  let sent = 0;
  for (const item of items) {
    if (item.status === "pending" || item.status === "sending") waiting += 1;
    else if (item.status === "rejected") rejected += 1;
    else sent += 1;
  }
  return { waiting, rejected, sent };
}
