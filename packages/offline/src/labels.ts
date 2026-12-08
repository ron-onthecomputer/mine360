import type { OutboxEndpoint, OutboxStatus } from "./outbox-db";

export const OUTBOX_STATUS_LABELS: Record<OutboxStatus, string> = {
  pending: "Waiting to send",
  sending: "Sending…",
  sent: "Sent ✓",
  rejected: "Rejected – needs attention",
};

export const OUTBOX_ENDPOINT_LABELS: Record<OutboxEndpoint, string> = {
  "problem-reports": "Problem report",
  "delay-notes": "Delay note",
  "trip-counts": "Trip count",
};
