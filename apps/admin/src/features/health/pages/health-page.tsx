import { usePlatformHealth } from "@mine360/api-client";
import { formatDuration, formatHarare } from "@mine360/domain";
import { Button, ErrorState, PageHeader, Skeleton, StatCard } from "@mine360/ui";
import { ActivityIcon, ArchiveIcon, CableIcon, DatabaseIcon, GaugeIcon, HardDriveIcon, RefreshCwIcon, TimerIcon, TriangleAlertIcon } from "lucide-react";
import { lazy, Suspense, useEffect } from "react";
import { Link } from "react-router";
import type { SparklineProps } from "../components/sparkline";
import {
  backupAgeHours,
  BACKUP_MAX_AGE_H,
  DISK_WARN_PCT,
  formatErrorRate,
  HEALTH_REFRESH_MS,
  isBackupOverdue,
  toSample,
} from "../lib/health";
import { DemoResetCard } from "../../demo/components/demo-reset-card";
import { useHealthHistory } from "../lib/history-store";

// Recharts loads after the page: the Health route (the app's start page) must not wait for it.
const LazySparkline = lazy(() => import("../components/sparkline").then((m) => ({ default: m.Sparkline })));

function Sparkline(props: SparklineProps) {
  return (
    <Suspense fallback={<p className="text-xs text-muted-foreground">Loading trend…</p>}>
      <LazySparkline {...props} />
    </Suspense>
  );
}

const ms = (v: number) => `${Math.round(v)} ms`;
const seconds = (v: number) => `${Math.round(v)} s`;
const count = (v: number) => String(Math.round(v));

/** Platform health from GET /platform/health, refreshed every 30 s, with this session's trends. */
export function HealthPage() {
  const health = usePlatformHealth({ refetchInterval: HEALTH_REFRESH_MS });
  const samples = useHealthHistory((s) => s.samples);
  const record = useHealthHistory((s) => s.record);
  const { data, dataUpdatedAt } = health;

  useEffect(() => {
    if (data && dataUpdatedAt) record(toSample(data, dataUpdatedAt));
  }, [data, dataUpdatedAt, record]);

  const series = (key: "p95_ms" | "error_rate" | "ingest_lag_s" | "ws_connections") => samples.map((s) => s[key]);
  const now = new Date(dataUpdatedAt);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Health"
        description="API latency, errors, database, ingest lag, live connections and backups."
        actions={
          <>
            {dataUpdatedAt ? (
              <p className="text-sm text-muted-foreground" aria-live="polite">
                Updated {formatHarare(new Date(dataUpdatedAt).toISOString(), "time")} · refreshes every 30 s
              </p>
            ) : null}
            <Button type="button" variant="outline" onClick={() => void health.refetch()} disabled={health.isFetching}>
              <RefreshCwIcon aria-hidden="true" className={health.isFetching ? "animate-spin" : undefined} />
              Refresh now
            </Button>
          </>
        }
      />
      {health.error ? (
        <ErrorState
          title={data ? "The latest refresh failed — showing the previous reading" : "Platform health could not be loaded"}
          message={health.error.detail || health.error.title}
          onRetry={() => void health.refetch()}
        />
      ) : null}
      {!data ? (
        health.isPending ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-36" />
            ))}
          </div>
        ) : null
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard
              label="API p95 latency"
              icon={GaugeIcon}
              value={ms(data.api.p95_ms)}
              hint={<Sparkline values={series("p95_ms")} label="API p95 latency" format={ms} />}
            />
            <StatCard
              label="API error rate"
              icon={ActivityIcon}
              value={formatErrorRate(data.api.error_rate)}
              hint={<Sparkline values={series("error_rate")} label="API error rate" format={formatErrorRate} />}
            />
            <StatCard
              label="Database"
              icon={DatabaseIcon}
              value={data.db.ok ? "OK" : "Down"}
              tone={data.db.ok ? "default" : "danger"}
              toneLabel="Database is not answering"
            />
            <StatCard
              label="Database disk"
              icon={HardDriveIcon}
              value={`${Math.round(data.db.disk_pct)} %`}
              tone={data.db.disk_pct >= DISK_WARN_PCT ? "warning" : "default"}
              toneLabel={`Disk almost full (${DISK_WARN_PCT} % or more)`}
              hint="Share of the database disk in use"
            />
            <StatCard
              label="Ingest lag"
              icon={TimerIcon}
              value={seconds(data.ingest_lag_s)}
              hint={<Sparkline values={series("ingest_lag_s")} label="Ingest lag" format={seconds} />}
            />
            <StatCard
              label="WebSocket connections"
              icon={CableIcon}
              value={count(data.ws_connections)}
              hint={<Sparkline values={series("ws_connections")} label="WebSocket connections" format={count} />}
            />
            <StatCard
              label="Last backup"
              icon={ArchiveIcon}
              value={data.last_backup_at ? formatHarare(data.last_backup_at) : null}
              missingText="No backup recorded"
              tone={isBackupOverdue(data.last_backup_at, now) ? "danger" : "default"}
              toneLabel={`Backup overdue — older than ${BACKUP_MAX_AGE_H} h`}
              hint={
                data.last_backup_at
                  ? `${formatDuration((backupAgeHours(data.last_backup_at, now) ?? 0) * 3600)} ago`
                  : `A backup is due at least every ${BACKUP_MAX_AGE_H} h`
              }
            />
          </div>
          <DevicesSummary devices={data.devices} />
        </>
      )}
      <DemoResetCard />
    </div>
  );
}

function DevicesSummary({ devices }: { devices: { status: string }[] }) {
  const notOk = devices.filter((d) => d.status !== "ok").length;
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      {notOk > 0 ? <TriangleAlertIcon aria-hidden="true" className="size-4" /> : null}
      <span>
        {devices.length} devices · {notOk === 0 ? "all reporting normally" : `${notOk} not reporting normally`}
      </span>
      <Link to="/devices" className="font-semibold underline underline-offset-4">
        Open Devices
      </Link>
    </p>
  );
}
