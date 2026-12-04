import type { PlatformHealth } from "@mine360/schemas";

/** A backup older than this is overdue and shown in red (task 12). */
export const BACKUP_MAX_AGE_H = 26;
/** Database disk use at or above this is a warning. */
export const DISK_WARN_PCT = 85;
/** How often the Health page reloads (ms). */
export const HEALTH_REFRESH_MS = 30_000;

/** Hours since the last backup, or null when there has never been one. */
export function backupAgeHours(lastBackupAt: string | null, now: Date): number | null {
  if (!lastBackupAt) return null;
  return (now.getTime() - Date.parse(lastBackupAt)) / 3_600_000;
}

/** True when there is no backup or the last one is older than 26 h. */
export function isBackupOverdue(lastBackupAt: string | null, now: Date): boolean {
  const age = backupAgeHours(lastBackupAt, now);
  return age === null || age > BACKUP_MAX_AGE_H;
}

/** Seconds since a device was last seen (never negative), or null when never seen. */
export function secondsSince(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  return Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
}

/** "0.4 %" from a 0–1 error rate. */
export function formatErrorRate(rate: number): string {
  const pct = rate * 100;
  return `${pct < 1 ? pct.toFixed(1) : pct.toFixed(0)} %`;
}

/** One reading kept in memory for this session's sparklines. */
export interface HealthSample {
  at: number;
  p95_ms: number;
  error_rate: number;
  ingest_lag_s: number;
  ws_connections: number;
  disk_pct: number;
}

export function toSample(health: PlatformHealth, at: number): HealthSample {
  return {
    at,
    p95_ms: health.api.p95_ms,
    error_rate: health.api.error_rate,
    ingest_lag_s: health.ingest_lag_s,
    ws_connections: health.ws_connections,
    disk_pct: health.db.disk_pct,
  };
}

/**
 * Devices sorted most stale first: never seen, then oldest last-seen time. Ties keep name order.
 */
export function byMostStale<T extends { last_seen_at: string | null; name: string }>(devices: readonly T[]): T[] {
  return [...devices].sort((a, b) => {
    if (a.last_seen_at === b.last_seen_at) return a.name.localeCompare(b.name);
    if (a.last_seen_at === null) return -1;
    if (b.last_seen_at === null) return 1;
    return a.last_seen_at.localeCompare(b.last_seen_at);
  });
}
