import { useCvObservationPages } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import { CV_OBSERVATION_STATUSES, type Camera, type CvObservation, type CvObservationStatus } from "@mine360/schemas";
import { Badge, Button, DataTable, dataTableColumns, Label, NativeSelect, NativeSelectOption, SimulatedBadge } from "@mine360/ui";
import { ClockAlertIcon, HistoryIcon } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import { formatConfidence, OBSERVATION_KIND, OBSERVATION_STATUS } from "../lib/labels";

export function ObservationStatusBadge({ status }: { status: CvObservationStatus }) {
  const { label, icon: Icon, variant } = OBSERVATION_STATUS[status];
  return (
    <Badge variant={variant} data-status={status}>
      <Icon aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}

const col = dataTableColumns<CvObservation>();
const KINDS = Object.keys(OBSERVATION_KIND) as CvObservation["kind"][];

function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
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

/**
 * Every camera observation, newest first, filterable by status (server), camera and kind, and
 * "slow cycles only" (server, CONTRACT-PROPOSAL CQ-38) so the PM can review slow excavator cycles.
 */
export function ObservationsTable({ cameras, initialSlow = false }: { cameras: readonly Camera[]; initialSlow?: boolean }) {
  const [status, setStatus] = useState<CvObservationStatus | "">("");
  const [slow, setSlow] = useState(initialSlow);
  const [cameraId, setCameraId] = useState("");
  const [kind, setKind] = useState<CvObservation["kind"] | "">("");
  const list = useCvObservationPages({ limit: 200, ...(status ? { status } : {}), ...(slow ? { slow: true } : {}) });
  const cameraName = useMemo(() => new Map(cameras.map((c) => [c.id, c.name])), [cameras]);

  const rows = useMemo(
    () =>
      (list.data?.pages ?? []).flatMap((page) => page.items).filter((o) => (!cameraId || o.camera_id === cameraId) && (!kind || o.kind === kind)),
    [list.data, cameraId, kind],
  );
  const anySimulated = rows.some((o) => o.simulated);

  const columns = [
    col.accessor("observed_at", {
      header: "Seen at",
     
      cell: (c) => <time dateTime={c.getValue()}>{formatHarare(c.getValue())}</time>,
    }),
    col.accessor((o) => cameraName.get(o.camera_id) ?? o.camera_id, { id: "camera", header: "Camera" }),
    col.accessor((o) => OBSERVATION_KIND[o.kind], { id: "kind", header: "What" }),
    col.accessor((o) => o.equipment_code ?? "", {
      id: "machine",
      header: "Machine",
      cell: (c) =>
        c.getValue() ? <span className="font-mono font-semibold">{c.getValue()}</span> : <span className="text-muted-foreground">Not identified</span>,
    }),
    col.accessor("confidence", { header: "Confidence (%)", cell: (c) => formatConfidence(c.getValue()) }),
    col.accessor((o) => o.cycle_duration_s ?? null, {
      id: "cycle",
      header: "Cycle (s)",
      sortUndefined: "last",
      cell: (c) => {
        const v = c.getValue() as number | null;
        return v === null ? <span className="text-muted-foreground">Not a cycle</span> : `${v} s`;
      },
    }),
    col.accessor("status", {
      header: "Status",
      cell: (c) => (
        <span className="flex flex-wrap items-center gap-1">
          <ObservationStatusBadge status={c.getValue()} />
          {c.row.original.late ? (
            <Badge variant="outline">
              <ClockAlertIcon aria-hidden="true" />
              <span>Arrived late</span>
            </Badge>
          ) : null}
        </span>
      ),
    }),
  ];

  return (
    <section aria-labelledby="observations-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="observations-title" className="text-lg font-medium">
          Observations
        </h2>
        {anySimulated ? <SimulatedBadge /> : null}
      </div>
      <p className="text-sm text-muted-foreground">
        What the cameras detected. Only accepted observations count: an accepted gate observation adds a camera time to the deployment beside
        any GPS or manual time, and accepted scoop cycles feed the camera estimate. Cameras count bucket cycles, never gold.
      </p>
      <DataTable
        caption="Camera observations"
        columns={columns}
        data={rows}
        numericColumns={["confidence", "cycle"]}
        getRowId={(o) => o.id}
        isLoading={list.isPending}
        error={list.error?.message ?? null}
        onRetry={() => void list.refetch()}
        searchLabel="Search observations"
        emptyTitle="No observations match these filters"
        toolbar={
          <>
            <FilterSelect label="Status" value={status} onChange={(v) => setStatus(v as CvObservationStatus | "")}>
              <NativeSelectOption value="">All statuses</NativeSelectOption>
              {CV_OBSERVATION_STATUSES.map((s) => (
                <NativeSelectOption key={s} value={s}>
                  {OBSERVATION_STATUS[s].label}
                </NativeSelectOption>
              ))}
            </FilterSelect>
            <FilterSelect label="Camera" value={cameraId} onChange={setCameraId}>
              <NativeSelectOption value="">All cameras</NativeSelectOption>
              {cameras.map((c) => (
                <NativeSelectOption key={c.id} value={c.id}>
                  {c.name}
                </NativeSelectOption>
              ))}
            </FilterSelect>
            <FilterSelect label="Cycle speed" value={slow ? "slow" : ""} onChange={(v) => setSlow(v === "slow")}>
              <NativeSelectOption value="">All cycles</NativeSelectOption>
              <NativeSelectOption value="slow">Slower than the machine's normal cycle</NativeSelectOption>
            </FilterSelect>
            <FilterSelect label="What" value={kind} onChange={(v) => setKind(v as CvObservation["kind"] | "")}>
              <NativeSelectOption value="">Everything</NativeSelectOption>
              {KINDS.map((k) => (
                <NativeSelectOption key={k} value={k}>
                  {OBSERVATION_KIND[k]}
                </NativeSelectOption>
              ))}
            </FilterSelect>
          </>
        }
      />
      {list.hasNextPage ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            <HistoryIcon aria-hidden="true" />
            {list.isFetchingNextPage ? "Loading…" : "Load older observations"}
          </Button>
          <p className="text-sm text-muted-foreground">
            {(list.data?.pages ?? []).reduce((n, page) => n + page.items.length, 0)} newest loaded; older ones are not shown yet.
          </p>
        </div>
      ) : null}
    </section>
  );
}
