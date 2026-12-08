import { problemMessage, useDashboard, useProblemReports, useShiftRequests } from "@mine360/api-client";
import { formatHarare, formatQty, MACHINE_STATE_LABELS, SHIFT_REQUEST_KIND_LABELS } from "@mine360/domain";
import type { DashboardSummary, EstimateValue } from "@mine360/schemas";
import { CameraProblemBanner } from "../../shared/components/camera-problem-banner";
import { EstimateBadge, ErrorState, EstimateFigure, MachineStateBadge, panelClass, ProblemKindBadge, SeverityBadge, Skeleton, StatusBadge } from "@mine360/ui";
import { ArrowRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { BeforeShiftEnd } from "./before-shift-end";
import { SectionMap } from "./section-map";

function Panel({ title, link, children }: { title: string; link?: { to: string; label: string }; children: ReactNode }) {
  return (
    <section aria-label={title} className={panelClass("card", "flex flex-col gap-2")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-medium">{title}</h3>
        {link ? (
          <Link to={link.to} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold underline underline-offset-4">
            {link.label}
            <ArrowRightIcon aria-hidden="true" className="size-3.5" />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function Crew({ attendance }: { attendance: DashboardSummary["attendance"] }) {
  const rows: [string, number][] = [
    ["Expected", attendance.expected],
    ["Present", attendance.present],
    ["Late", attendance.late],
    ["Absent", attendance.absent],
    ["On leave", attendance.leave],
    ["Not marked", attendance.unmarked],
  ];
  return (
    <dl className="grid grid-cols-3 gap-2">
      {rows.map(([label, n]) => (
        <div key={label} className="flex flex-col">
          <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
          <dd className="tabular text-lg font-medium">{n}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A figure in a machine row: its value, or why there is none (never 0, never another kind, INV-10/11). */
function RowFigure({ value }: { value: EstimateValue }) {
  if (value.available && value.value !== null) return <span className="tabular font-semibold">{formatQty(value.value, value.unit)}</span>;
  const reason = value.assumptions[0] ?? "Not available";
  return <span className="text-sm text-muted-foreground">{value.kind === "measured" && !reason.startsWith("Not measured") ? `Not measured — ${reason}` : reason}</span>;
}

/**
 * ADD-25: the section's output now. Target, the supervisors' expectation and the three kinds of
 * figure side by side (INV-11), then each machine on its own line. Nothing is added into one "output".
 */
function SectionOutput({ production, targetT }: { production: DashboardSummary["production"]; targetT: number | null }) {
  const rows = production.by_machine ?? [];
  return (
    <section aria-label="Section output" className={panelClass("card", "flex flex-col gap-3")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-medium">Section output</h3>
        <Link to="/deployments" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold underline underline-offset-4">
          Record output
          <ArrowRightIcon aria-hidden="true" className="size-3.5" />
        </Link>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div>
          <dt className="font-semibold text-muted-foreground">Section target</dt>
          <dd className="tabular text-base font-medium">{formatQty(targetT, "t") ?? "No target set"}</dd>
        </div>
        <div>
          <dt className="font-semibold text-muted-foreground">Expected by managers at release</dt>
          <dd className="tabular text-base font-medium">{formatQty(production.supervisor_expected_t, "t") ?? "Not recorded"}</dd>
        </div>
      </dl>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <EstimateFigure label="Expected" value={production.expected_t} />
        <EstimateFigure label="Camera estimate" value={production.camera_estimate_t} />
        <EstimateFigure label="Measured" value={production.measured_t} missingPrefix="Not measured" />
      </div>
      {rows.length > 0 ? (
        <ul aria-label="Output by machine" className="flex flex-col divide-y">
          {rows.map((r) => (
            <li key={r.deployment_id} className="grid gap-2 py-2 sm:grid-cols-[8rem_1fr_1fr_1fr] sm:items-center">
              <span className="flex flex-wrap items-center gap-2">
                <Link to={`/deployments/${r.deployment_id}`} className="font-mono font-bold underline underline-offset-4">
                  {r.equipment_code}
                </Link>
                <StatusBadge status={r.status} />
              </span>
              {(["expected_t", "camera_estimate_t", "measured_t"] as const).map((k) => (
                <span key={k} className="flex flex-wrap items-center gap-2">
                  <EstimateBadge kind={r[k].kind} />
                  <RowFigure value={r[k]} />
                </span>
              ))}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No machines released in this section yet.</p>
      )}
    </section>
  );
}

function MachineGroup({ title, items }: { title: string; items: DashboardSummary["machines"]["items"] }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm font-semibold">
        {title} ({items.length})
      </p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">None</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((m) => (
            <li key={m.equipment_id} className="flex flex-wrap items-center gap-2 text-sm">
              {m.deployment_id ? (
                <Link to={`/deployments/${m.deployment_id}`} className="font-bold underline underline-offset-4">
                  {m.code}
                </Link>
              ) : (
                <span className="font-bold">{m.code}</span>
              )}
              <MachineStateBadge state={m.state} />
              {m.reason ? <span className="text-muted-foreground">{m.reason}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Equipment({ machines }: { machines: DashboardSummary["machines"]["items"] }) {
  const waiting = machines.filter((m) => !m.deployment_id && m.state !== "broken");
  // ADD-24: a machine that came back (or whose release was cancelled) is no longer "released".
  const done = (m: (typeof machines)[number]) => m.deployment_status === "returned" || m.deployment_status === "cancelled";
  const released = machines.filter((m) => m.deployment_id && !done(m));
  const back = machines.filter((m) => m.deployment_id && done(m));
  const broken = machines.filter((m) => !m.deployment_id && m.state === "broken");
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <MachineGroup title="Waiting to be released" items={waiting} />
      <MachineGroup title="Released today" items={released} />
      <MachineGroup title="Back at base" items={back} />
      <MachineGroup title={MACHINE_STATE_LABELS.broken} items={broken} />
    </div>
  );
}

/**
 * The supervisor's section at a glance (docs/role-scope.md §2.1): crew, equipment, output,
 * requests, problems, alerts, a map and what must be done before the shift ends. Everything is
 * limited to this section and today (the server enforces it, INV-20).
 */
export function SectionSummary({
  shiftId,
  sectionId,
  sectionName,
  targetT = null,
}: {
  shiftId: string;
  sectionId: string;
  sectionName: string;
  targetT?: number | null;
}) {
  const dashboard = useDashboard({ section_id: sectionId }, { refetchInterval: 60_000 });
  const requests = useShiftRequests({ section_id: sectionId, state: "open", limit: 50 });
  const problems = useProblemReports({ section_id: sectionId, status: "open", limit: 50 });

  if (dashboard.isPending) return <Skeleton className="h-48 w-full" aria-label={`Loading ${sectionName}`} />;
  if (dashboard.error) {
    return <ErrorState title={problemMessage(dashboard.error).title} message={problemMessage(dashboard.error).detail} onRetry={() => void dashboard.refetch()} />;
  }
  const d = dashboard.data;
  return (
    <div className="flex flex-col gap-3">
      {/* INV-14: a camera problem banner and no operator-delay accusations from that camera. */}
      <CameraProblemBanner cameras={d.cameras} />
      <SectionOutput production={d.production} targetT={targetT} />
      {d.attention.length > 0 ? (
        <Panel title="Alerts for this section">
          <ul className="flex flex-col gap-2">
            {d.attention.slice(0, 5).map((a) => (
              <li key={a.id} data-severity={a.severity} className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <SeverityBadge severity={a.severity} />
                  <span className="font-semibold">{a.title}</span>
                </span>
                {a.detail ? <span className="text-sm text-muted-foreground">{a.detail}</span> : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel title="Crew" link={{ to: "/shift/attendance", label: "Attendance" }}>
        <Crew attendance={d.attendance} />
      </Panel>
      <Panel title="Equipment" link={{ to: "/deployments/release", label: "Release equipment" }}>
        <Equipment machines={d.machines.items} />
      </Panel>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Open requests" link={{ to: "/shift/requests", label: "All requests" }}>
          {requests.isPending ? (
            <Skeleton className="h-12 w-full" />
          ) : (requests.data?.items.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">No open requests.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {requests.data?.items.map((r) => (
                <li key={r.id}>
                  <span className="font-semibold">{SHIFT_REQUEST_KIND_LABELS[r.kind]}</span> {r.for_employee ? `for ${r.for_employee.name}` : "for the crew"} — {r.note}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Equipment problems" link={{ to: "/shift/problem-reports", label: "Problem reports" }}>
          {problems.isPending ? (
            <Skeleton className="h-12 w-full" />
          ) : (problems.data?.items.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">No open problems.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {problems.data?.items.map((p) => (
                <li key={p.id} className="flex flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <ProblemKindBadge kind={p.kind} />
                    {p.equipment_code ? <span className="font-semibold">{p.equipment_code}</span> : null}
                    <span className="text-muted-foreground">{formatHarare(p.occurred_at)}</span>
                  </span>
                  <span>{p.description}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <SectionMap />
        <BeforeShiftEnd shiftId={shiftId} sectionId={sectionId} />
      </div>
    </div>
  );
}
