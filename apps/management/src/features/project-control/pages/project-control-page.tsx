import { useSections, useShiftClosures, useShifts } from "@mine360/api-client";
import { CorrectionsPanel, RequirePermission } from "@mine360/auth";
import { formatHarare, formatQty, harareToday, shiftLabel } from "@mine360/domain";
import type { Shift, ShiftClosure } from "@mine360/schemas";
import { Badge, DataTable, dataTableColumns, NeedsConnectionButton, PageHeader } from "@mine360/ui";
import { CircleCheckIcon, CircleDashedIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { addDays } from "../../shared/lib/dates";
import { InspectionsPanel, ProblemReportsPanel, ShiftRequestsPanel } from "../components/field-records";
import { ShiftTargetsFormView } from "../components/shift-plan-form";

const col = dataTableColumns<Shift>();
const closureCol = dataTableColumns<ShiftClosure>();
const hhmm = (iso: string | null) => (iso ? formatHarare(iso, "time") : "not recorded");

/** ADD-20: closed section shifts with their actual hours (#40) and whether the handover was accepted. */
function ClosuresPanel({ sectionName }: { sectionName: (id: string) => string }) {
  const today = harareToday();
  const closures = useShiftClosures({ from: addDays(today, -13), limit: 200 });
  const columns = [
    closureCol.accessor("closed_at", {
      header: "Shift",
      cell: (c) => `${formatHarare(c.row.original.shift_date + "T12:00:00Z", "weekday-date")} · ${sectionName(c.row.original.section_id)}`,
    }),
    closureCol.accessor((r) => `${hhmm(r.started_at)}–${hhmm(r.ended_at)}`, { id: "hours", header: "Actual hours" }),
    closureCol.accessor("closed_by_name", { header: "Closed by" }),
    closureCol.accessor("handover_note", { header: "Handover", cell: (c) => <span className="whitespace-pre-line">{c.getValue()}</span> }),
    closureCol.accessor((r) => r.handover_accepted_at ?? "", {
      id: "accepted",
      header: "Taken over",
      cell: (c) => {
        const r = c.row.original;
        return r.handover_accepted_at ? (
          <Badge variant="success">
            <CircleCheckIcon aria-hidden="true" />
            {r.handover_accepted_by_name} at {formatHarare(r.handover_accepted_at, "time")}
          </Badge>
        ) : (
          <Badge variant="warning">
            <CircleDashedIcon aria-hidden="true" />
            Not accepted{r.handover_to_name ? ` (${r.handover_to_name})` : ""}
          </Badge>
        );
      },
    }),
  ];
  return (
    <DataTable
      caption="Closed shifts and handovers"
      columns={columns}
      data={closures.data?.items ?? []}
      getRowId={(r) => `${r.shift_id}-${r.section_id}`}
      isLoading={closures.isPending}
      error={closures.error ? closures.error.detail || closures.error.title : null}
      onRetry={() => void closures.refetch()}
      searchLabel="Search closed shifts"
      emptyTitle="No shifts closed in the last two weeks"
    />
  );
}

/** #10: links from the dashboard land on their list (#requests, #problems, #inspections, #corrections). */
function useScrollToHash(ready: boolean) {
  const { hash, search } = useLocation();
  const target = hash ? hash.slice(1) : new URLSearchParams(search).get("focus");
  useEffect(() => {
    if (!target || !ready) return;
    document.getElementById(target)?.scrollIntoView?.({ block: "start" });
  }, [target, ready]);
}

/** Project control: shift targets (Project Manager, ADD-17) and the shifts the supervisors planned. */
export function ProjectControlPage() {
  const today = harareToday();
  const shifts = useShifts({ from: addDays(today, -13), limit: 200 });
  const sections = useSections();
  const sectionName = (id: string) => sections.data?.items.find((s) => s.id === id)?.name ?? id;
  const items = shifts.data?.items ?? [];
  const [editing, setEditing] = useState<string | null>(null);
  const now = new Date().toISOString();
  const [search] = useSearchParams();
  useScrollToHash(!shifts.isPending);

  const columns = [
    col.accessor("starts_at", {
      header: "Shift",
      cell: (c) => {
        const s = c.row.original;
        return (
          <span className="flex flex-col">
            <span>
              {formatHarare(c.getValue(), "weekday-date")} · {shiftLabel(s)}
            </span>
            <span className="text-xs text-muted-foreground">
              Planned {formatHarare(s.starts_at, "time")}–{formatHarare(s.ends_at, "time")}
              {(s.section_hours ?? [])
                .map((h) => ` · ${sectionName(h.section_id)} ${hhmm(h.started_at)}–${h.ended_at ? formatHarare(h.ended_at, "time") : "…"}`)
                .join("")}
            </span>
          </span>
        );
      },
    }),
    col.accessor((s) => s.section_ids.map(sectionName).join(", "), { id: "sections", header: "Sections" }),
    col.accessor((s) => s.target_t ?? null, {
      id: "target",
      header: "Target (t)",
      cell: (c) => {
        const v = c.getValue() as number | null;
        const shift = c.row.original;
        const perSection = shift.section_targets.map((t) => `${sectionName(t.section_id)} ${formatQty(t.target_t, "t")}`).join(" · ");
        return (
          <span className="flex flex-col">
            <span>{v === null ? <span className="text-muted-foreground">No target set</span> : formatQty(v, "t")}</span>
            {perSection ? <span className="text-xs text-muted-foreground">{perSection}</span> : null}
          </span>
        );
      },
    }),
    col.display({
      id: "set_targets",
      header: "Targets",
      cell: (c) =>
        c.row.original.ends_at > now ? (
          <RequirePermission perm="shift.target">
            <NeedsConnectionButton size="sm" variant="outline" onClick={() => setEditing(c.row.original.id)}>
              Set targets
            </NeedsConnectionButton>
          </RequirePermission>
        ) : (
          <span className="text-muted-foreground">Ended</span>
        ),
    }),
    col.accessor("planned_by_name", { header: "Planned by" }),
    col.accessor((s) => s.notes ?? "", { id: "notes", header: "Notes", cell: (c) => c.getValue() || <span className="text-muted-foreground">None</span> }),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Project control" description="Shift plans and targets, requests from the field, problem reports, pre-start inspections and corrections." />
      <section aria-labelledby="shifts-title" className="flex flex-col gap-3">
        <h2 id="shifts-title" className="text-lg font-medium">
          Shifts and targets
        </h2>
        <p className="text-sm text-muted-foreground">
          Section supervisors plan the shifts with their planned hours and record when each section actually starts and ends. You set the targets for each
          shift and section.
        </p>
        {editing && items.find((x) => x.id === editing) ? (
          <ShiftTargetsFormView shift={items.find((x) => x.id === editing) as Shift} sectionName={sectionName} onDone={() => setEditing(null)} />
        ) : null}
        <DataTable
          caption="Planned shifts"
          columns={columns}
          data={items}
          numericColumns={["target"]}
          getRowId={(s) => s.id}
          isLoading={shifts.isPending}
          error={shifts.error ? shifts.error.detail || shifts.error.title : null}
          onRetry={() => void shifts.refetch()}
          searchLabel="Search shifts"
          emptyTitle="No shifts planned in the last two weeks"
        />
      </section>
      <section id="closures" aria-labelledby="closures-title" className="flex flex-col gap-3">
        <h2 id="closures-title" className="text-lg font-medium">
          Closed shifts and handovers
        </h2>
        <ClosuresPanel sectionName={sectionName} />
      </section>
      <section id="requests" aria-labelledby="requests-title" className="flex flex-col gap-3">
        <h2 id="requests-title" className="text-lg font-medium">
          Requests from the field
        </h2>
        <p className="text-sm text-muted-foreground">Food, PPE, tools, equipment and assistance requested by supervisors and employees.</p>
        <ShiftRequestsPanel />
      </section>
      <section id="problems" aria-labelledby="problems-title" className="flex flex-col gap-3">
        <h2 id="problems-title" className="text-lg font-medium">
          Problem reports and Safety stops
        </h2>
        <ProblemReportsPanel />
      </section>
      <section id="inspections" aria-labelledby="inspections-title" className="flex flex-col gap-3">
        <h2 id="inspections-title" className="text-lg font-medium">
          Pre-start inspections today
        </h2>
        <InspectionsPanel />
      </section>
      <RequirePermission perm={["correction.request", "correction.decide"]}>
        <section id="corrections" aria-labelledby="corrections-title" className="flex flex-col gap-3">
          <h2 id="corrections-title" className="text-lg font-medium">
            Corrections
          </h2>
          <CorrectionsPanel highlightId={search.get("correction")} />
        </section>
      </RequirePermission>
    </div>
  );
}
