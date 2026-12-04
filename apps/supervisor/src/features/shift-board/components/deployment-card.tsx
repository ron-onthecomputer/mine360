import { problemMessage, useDeploymentTimeline } from "@mine360/api-client";
import { formatHarare, nextDeploymentAction } from "@mine360/domain";
import type { Deployment, DeploymentEvent } from "@mine360/schemas";
import { Button, Card, CardContent, CardHeader, panelClass, Skeleton, SourceBadge, StatusBadge } from "@mine360/ui";
import { Link } from "react-router";
import { ArrowRightIcon, ChevronRightIcon, CircleCheckIcon, UserRoundIcon } from "lucide-react";

/** One time with its source (INV-02): "07:18 [Camera]". */
function TimeWithSource({ event }: { event: DeploymentEvent }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <time dateTime={event.occurred_at} className="font-semibold">
        {formatHarare(event.occurred_at)}
      </time>
      <SourceBadge source={event.source} reportedByName={event.reported_by_name} />
    </span>
  );
}

/**
 * Released and departed stay separate rows (INV-01). Every departure source is shown, never
 * merged (INV-02).
 */
function ReleaseAndDeparture({ deploymentId }: { deploymentId: string }) {
  const timeline = useDeploymentTimeline(deploymentId);
  if (timeline.isPending) {
    return (
      <div aria-label="Loading times" className="flex flex-col gap-2">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-6 w-48" />
      </div>
    );
  }
  if (timeline.isError) {
    return <p className="text-sm text-destructive">Times could not be loaded: {problemMessage(timeline.error).title}</p>;
  }
  const released = timeline.data.filter((e) => e.kind === "released");
  const departed = timeline.data.filter((e) => e.kind === "departed");
  return (
    <dl className="grid grid-cols-label items-start gap-x-3 gap-y-2 text-sm">
      <dt className="pt-0.5 font-semibold text-muted-foreground">Released</dt>
      <dd className="flex flex-col gap-1">
        {released.length > 0 ? released.map((e) => <TimeWithSource key={e.id} event={e} />) : <span>—</span>}
      </dd>
      <dt className="pt-0.5 font-semibold text-muted-foreground">Departed</dt>
      <dd className="flex flex-col gap-1">
        {departed.length > 0 ? (
          departed.map((e) => <TimeWithSource key={e.id} event={e} />)
        ) : (
          <span className="text-muted-foreground">Not departed yet</span>
        )}
      </dd>
    </dl>
  );
}

export function DeploymentCard({ deployment }: { deployment: Deployment }) {
  const next = nextDeploymentAction(deployment.status);
  const support = deployment.support_equipment.map((s) => `${s.code} (${s.role})`).join(", ");
  return (
    <Card aria-labelledby={`dep-${deployment.id}`}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h3 id={`dep-${deployment.id}`} className="font-mono text-lg font-medium">
            {deployment.primary_equipment.code}
          </h3>
          <p className="flex items-center gap-1.5 text-sm">
            <UserRoundIcon aria-hidden="true" className="size-4" />
            {deployment.operator.name}
          </p>
          {support ? <p className="text-sm text-muted-foreground">With {support}</p> : null}
          {deployment.support_unavailable_reason ? (
            <p className="text-sm text-muted-foreground">No support machine: {deployment.support_unavailable_reason}</p>
          ) : null}
        </div>
        <StatusBadge status={deployment.status} />
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ReleaseAndDeparture deploymentId={deployment.id} />
        <p className={panelClass("well", "flex items-center gap-2 px-3 py-2 text-sm font-semibold")}>
          {next.done ? <CircleCheckIcon aria-hidden="true" className="size-4" /> : <ArrowRightIcon aria-hidden="true" className="size-4" />}
          <span>
            <span className="sr-only">Next: </span>
            {deployment.status === "cancelled" && deployment.cancel_reason ? `Cancelled: ${deployment.cancel_reason}` : next.label}
          </span>
        </p>
        <Button asChild variant="outline" className="self-start">
          <Link to={`/deployments/${deployment.id}`} aria-label={`Open deployment ${deployment.primary_equipment.code}`}>
            Open deployment
            <ChevronRightIcon aria-hidden="true" />
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}
