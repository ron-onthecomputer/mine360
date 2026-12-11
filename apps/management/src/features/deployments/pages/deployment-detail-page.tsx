import { problemMessage, useCameras, useCorrections, useDeployment, useDeploymentEstimates, useDeploymentTimeline, useOperatorPeriods } from "@mine360/api-client";
import { RequestCorrectionDialog, usePermission, type CorrectableField } from "@mine360/auth";
import type { Deployment, DeploymentEvent } from "@mine360/schemas";
import { formatHarare, formatQty } from "@mine360/domain";
import { Alert, AlertDescription, AlertTitle, Button, ErrorState, PageHeader, SimulatedBadge, Skeleton, StatusBadge } from "@mine360/ui";
import { ArrowLeftIcon, FilePenIcon, UserRoundIcon, VideoOffIcon } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { RecordOutput } from "../components/record-output";
import { useTodayShift } from "../../shared/hooks/use-today-shift";
import { ActionBar } from "../components/action-bar";
import { EstimatesPanel } from "../components/estimates-panel";
import { SnapshotCard } from "../components/snapshot-card";
import { TaskPlanCard } from "../components/task-plan-card";
import { DepartureGap, Timeline } from "../components/timeline";
import { EVENT_LABELS } from "../lib/lifecycle";

/** ADD-09: the release figures a supervisor may ask to correct (the snapshot itself is frozen, INV-05). */
function figureFields(d: Deployment): CorrectableField[] {
  return [
    { field: "one_way_distance_km", label: "One-way distance (km)", kind: "number", current: d.one_way_distance_km },
    { field: "planned_working_h", label: "Planned working (h)", kind: "number", current: d.planned_working_h },
    { field: "planned_idle_h", label: "Planned idle (h)", kind: "number", current: d.planned_idle_h },
    { field: "fuel_at_release_l", label: "Fuel at release (L)", kind: "number", current: d.fuel_at_release_l },
    { field: "supervisor_expected_t", label: "Expected output (t)", kind: "number", current: d.supervisor_expected_t ?? null },
  ];
}

type CorrectionTarget = { kind: "event"; event: DeploymentEvent } | { kind: "figures" };

/**
 * INV-14: when the machine's scoop camera is offline or stale, say so plainly. No operator-delay
 * accusations are made from a broken camera.
 */
function CameraProblem({ code }: { code: string }) {
  const canSee = usePermission("camera.view");
  const cameras = useCameras({ limit: 200 }, { enabled: canSee });
  const camera = cameras.data?.items.find((c) => c.purpose === "scoop_count" && c.assigned_equipment_code === code);
  if (!camera || camera.health === "ok") return null;
  return (
    <Alert variant="warning">
      <VideoOffIcon aria-hidden="true" />
      <AlertTitle className="flex flex-wrap items-center gap-2">
        Camera problem: {camera.name} is {camera.health}
        {camera.simulated ? <SimulatedBadge /> : null}
      </AlertTitle>
      <AlertDescription>
        {camera.last_frame_at ? `Last frame ${formatHarare(camera.last_frame_at)}. ` : ""}
        Camera figures stop at the last frame. No delay alerts are raised for {code} while the camera is down.
      </AlertDescription>
    </Alert>
  );
}

/** ADD-76: each operator's time on the machine, oldest first; only shown once someone took over. */
function Operators({ deploymentId }: { deploymentId: string }) {
  const periods = useOperatorPeriods(deploymentId);
  if (!periods.data || periods.data.length < 2) return null;
  return (
    <section aria-labelledby="operators-heading" className="flex flex-col gap-2">
      <h2 id="operators-heading" className="text-lg font-medium">
        Operators
      </h2>
      <ol className="flex flex-col gap-1 text-sm">
        {periods.data.map((p) => (
          <li key={`${p.operator.id}-${p.from}`}>
            <span className="font-semibold">{p.operator.name}</span>: {formatHarare(p.from)} – {p.to ? formatHarare(p.to) : "now"}
            {p.changed_by_name ? ` · change recorded by ${p.changed_by_name}` : " · at release"}
            {p.reason ? ` — "${p.reason}"` : ""}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function DeploymentDetailPage() {
  const { deploymentId = "" } = useParams();
  const deployment = useDeployment(deploymentId);
  const timeline = useDeploymentTimeline(deploymentId);
  const estimates = useDeploymentEstimates(deploymentId);
  const { sectionName } = useTodayShift();
  const canCorrect = usePermission("correction.request");
  const canSeeCorrections = usePermission(["correction.request", "correction.decide"]);
  const corrections = useCorrections({ limit: 200 }, { enabled: canSeeCorrections });
  const [correcting, setCorrecting] = useState<CorrectionTarget | null>(null);

  if (deployment.isPending) return <Skeleton className="h-64 w-full" />;
  if (deployment.isError) {
    const m = problemMessage(deployment.error);
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Deployment" />
        <ErrorState title={m.title} message={m.detail} onRetry={m.retryable ? () => void deployment.refetch() : undefined} />
      </div>
    );
  }
  const d = deployment.data;
  const events = timeline.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <Button asChild variant="ghost" className="self-start">
        <Link to="/deployments">
          <ArrowLeftIcon aria-hidden="true" />
          All deployments
        </Link>
      </Button>
      <PageHeader
        title={`Deployment ${d.primary_equipment.code}`}
        badges={<StatusBadge status={d.status} />}
        description={
          <>
            <span className="inline-flex items-center gap-1">
              <UserRoundIcon aria-hidden="true" className="size-4" />
              {d.operator.name}
            </span>
            {" · "}
            {sectionName(d.section_id)}
            {d.work_area ? ` · ${d.work_area.name}` : ""} · planned {formatHarare(d.planned_start_at)}–{formatHarare(d.planned_finish_at)}
          </>
        }
      />
      {d.status === "cancelled" && d.cancel_reason ? (
        <Alert>
          <AlertTitle>Cancelled</AlertTitle>
          <AlertDescription>Reason: {d.cancel_reason}</AlertDescription>
        </Alert>
      ) : null}
      {timeline.isSuccess ? <ActionBar deployment={d} events={events} /> : null}
      <RecordOutput deployment={d} events={events} />
      <CameraProblem code={d.primary_equipment.code} />

      <Operators deploymentId={d.id} />

      <section aria-labelledby="timeline-heading" className="flex flex-col gap-3">
        <h2 id="timeline-heading" className="text-lg font-medium">
          Timeline
        </h2>
        {timeline.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : timeline.isError ? (
          <ErrorState message={problemMessage(timeline.error).detail} onRetry={() => void timeline.refetch()} />
        ) : (
          <>
            <DepartureGap events={events} />
            <Timeline
              events={events}
              corrections={corrections.data?.items ?? []}
              onCorrect={canCorrect ? (event) => setCorrecting({ kind: "event", event }) : undefined}
            />
          </>
        )}
      </section>

      <section aria-labelledby="estimates-heading" className="flex flex-col gap-3">
        <h2 id="estimates-heading" className="text-lg font-medium">
          Estimates and measurement
        </h2>
        {estimates.isPending ? (
          <Skeleton className="h-48 w-full" />
        ) : estimates.isError ? (
          <ErrorState message={problemMessage(estimates.error).detail} onRetry={() => void estimates.refetch()} />
        ) : (
          <>
            {/* CQ-39: the supervisor's own expectation is a plan, shown apart from the calculated estimate (INV-11). */}
            <p className="text-sm">
              <span className="font-semibold">Expected output set at release (manager): </span>
              <span className="tabular">{formatQty(d.supervisor_expected_t, "t") ?? "Not recorded"}</span>
            </p>
            <EstimatesPanel estimates={estimates.data} />
          </>
        )}
      </section>

      <TaskPlanCard deployment={d} />
      <SnapshotCard snapshot={d.snapshot} />
      {canCorrect ? (
        <Button type="button" variant="outline" className="self-start" onClick={() => setCorrecting({ kind: "figures" })}>
          <FilePenIcon aria-hidden="true" />
          Correct release figures
        </Button>
      ) : null}
      {correcting?.kind === "event" ? (
        <RequestCorrectionDialog
          targetType="deployment_event"
          targetId={correcting.event.id}
          title={`${d.primary_equipment.code} · ${EVENT_LABELS[correcting.event.kind]}`}
          fields={[{ field: "occurred_at", label: "Time", kind: "time", current: correcting.event.occurred_at }]}
          onClose={() => setCorrecting(null)}
        />
      ) : correcting?.kind === "figures" ? (
        <RequestCorrectionDialog
          targetType="deployment"
          targetId={d.id}
          title={`${d.primary_equipment.code} deployment`}
          fields={figureFields(d)}
          onClose={() => setCorrecting(null)}
        />
      ) : null}
    </div>
  );
}
