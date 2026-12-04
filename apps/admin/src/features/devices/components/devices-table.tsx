import { usePlatformHealth } from "@mine360/api-client";
import { formatDuration, formatHarare } from "@mine360/domain";
import type { PlatformDevice } from "@mine360/schemas";
import { Badge, DataTable, dataTableColumns, Label, NativeSelect, NativeSelectOption, SimulatedBadge } from "@mine360/ui";
import { CircleCheckIcon, ClockAlertIcon, CrosshairIcon, HelpCircleIcon, WifiOffIcon, type LucideIcon } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import { byMostStale, HEALTH_REFRESH_MS, secondsSince } from "../../health/lib/health";

const KIND_LABEL: Record<string, string> = { gps_tracker: "GPS tracker", phone: "Phone", camera: "Camera" };
const kindLabel = (kind: string) => KIND_LABEL[kind] ?? kind;

const STATUS: Record<string, { label: string; icon: LucideIcon; variant: "success" | "warning" | "destructive" | "info" }> = {
  ok: { label: "OK", icon: CircleCheckIcon, variant: "success" },
  stale: { label: "Stale", icon: ClockAlertIcon, variant: "warning" },
  offline: { label: "Offline", icon: WifiOffIcon, variant: "destructive" },
  uncalibrated: { label: "Uncalibrated", icon: CrosshairIcon, variant: "info" },
};

function DeviceStatusBadge({ status }: { status: string }) {
  const meta = STATUS[status];
  const Icon = meta?.icon ?? HelpCircleIcon;
  return (
    <Badge variant={meta?.variant ?? "outline"} data-status={status}>
      <Icon aria-hidden="true" />
      <span>{meta?.label ?? status}</span>
    </Badge>
  );
}

function Filter({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </NativeSelect>
    </div>
  );
}

const col = dataTableColumns<PlatformDevice>();

export interface DevicesTableProps {
  caption: string;
  /** Device kinds on this tab, e.g. ["gps_tracker", "phone"]. */
  kinds: readonly string[];
}

/** Devices of the given kinds, most stale first, with kind, status and simulated filters. */
export function DevicesTable({ caption, kinds }: DevicesTableProps) {
  const health = usePlatformHealth({ refetchInterval: HEALTH_REFRESH_MS });
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState<"" | "simulated" | "real">("");
  const now = new Date(health.dataUpdatedAt);

  const all = useMemo(() => (health.data?.devices ?? []).filter((d) => kinds.includes(d.kind)), [health.data, kinds]);
  const statuses = [...new Set(all.map((d) => d.status))].sort();
  const rows = useMemo(
    () =>
      byMostStale(
        all.filter(
          (d) =>
            (!kind || d.kind === kind) &&
            (!status || d.status === status) &&
            (!source || (source === "simulated" ? d.simulated === true : d.simulated !== true)),
        ),
      ),
    [all, kind, status, source],
  );

  const columns = [
    col.accessor("name", { header: "Device", cell: (c) => <span className="font-semibold">{c.getValue()}</span> }),
    col.accessor((d) => kindLabel(d.kind), { id: "kind", header: "Type" }),
    col.accessor("status", { header: "Status", cell: (c) => <DeviceStatusBadge status={c.getValue()} /> }),
    col.accessor((d) => d.last_seen_at ?? "", {
      id: "last_seen",
      header: "Last seen",
      cell: (c) => {
        const iso = c.row.original.last_seen_at;
        const age = secondsSince(iso, now);
        return iso && age !== null ? (
          <span className="tabular">
            <time dateTime={iso}>{formatHarare(iso)}</time>
            <span className="text-muted-foreground"> · {formatDuration(age)} ago</span>
          </span>
        ) : (
          <span className="text-muted-foreground">Never seen</span>
        );
      },
    }),
    col.accessor((d) => (d.simulated ? "Simulated" : "Real device"), {
      id: "source",
      header: "Data source",
      cell: (c) => (c.row.original.simulated ? <SimulatedBadge /> : <span>Real device</span>),
    }),
  ];

  return (
    <DataTable
      caption={caption}
      columns={columns}
      data={rows}
      getRowId={(d) => d.id}
      rowTone={(d) => (d.status === "offline" ? "danger" : d.status === "stale" ? "warning" : undefined)}
      isLoading={health.isPending}
      error={health.error ? health.error.detail || health.error.title : null}
      onRetry={() => void health.refetch()}
      searchLabel="Search devices"
      emptyTitle="No devices match these filters"
      emptyDescription="Most stale devices are listed first."
      toolbar={
        <>
          {kinds.length > 1 ? (
            <Filter label="Type" value={kind} onChange={setKind}>
              <NativeSelectOption value="">All types</NativeSelectOption>
              {kinds.map((k) => (
                <NativeSelectOption key={k} value={k}>
                  {kindLabel(k)}
                </NativeSelectOption>
              ))}
            </Filter>
          ) : null}
          <Filter label="Status" value={status} onChange={setStatus}>
            <NativeSelectOption value="">All statuses</NativeSelectOption>
            {statuses.map((s) => (
              <NativeSelectOption key={s} value={s}>
                {STATUS[s]?.label ?? s}
              </NativeSelectOption>
            ))}
          </Filter>
          <Filter label="Data source" value={source} onChange={(v) => setSource(v as "" | "simulated" | "real")}>
            <NativeSelectOption value="">Simulated and real</NativeSelectOption>
            <NativeSelectOption value="simulated">Simulated only</NativeSelectOption>
            <NativeSelectOption value="real">Real devices only</NativeSelectOption>
          </Filter>
        </>
      }
    />
  );
}
