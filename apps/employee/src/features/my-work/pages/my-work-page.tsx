import { formatHarare } from "@mine360/domain";
import type { Deployment } from "@mine360/schemas";
import { Card, CardContent, CardHeader, CardTitle, EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge } from "@mine360/ui";
import { HardHatIcon } from "lucide-react";
import { harareDateOf, useMyDay } from "../../shared/hooks/use-my-day";
import { DeploymentTimes } from "../components/deployment-times";

function WorkCard({ deployment, sectionName }: { deployment: Deployment; sectionName: (id: string) => string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-2xl">{deployment.primary_equipment.code}</span>
          <StatusBadge status={deployment.status} />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {sectionName(deployment.section_id)} · planned {formatHarare(deployment.planned_start_at, "time")}–
          {formatHarare(deployment.planned_finish_at, "time")}
        </p>
        <DeploymentTimes deploymentId={deployment.id} />
      </CardContent>
    </Card>
  );
}

/** My deployments: today first, then earlier days, each with its separate recorded times. */
export function MyWorkPage() {
  const { deployments, sectionName, today } = useMyDay();
  const items = [...(deployments.data?.items ?? [])].sort((a, b) => b.planned_start_at.localeCompare(a.planned_start_at));
  const todays = items.filter((d) => harareDateOf(d.planned_start_at) === today);
  const earlier = items.filter((d) => harareDateOf(d.planned_start_at) !== today);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="My work" description="Your machines and the times recorded for them, with where each time came from." />
      {deployments.isPending ? (
        <Skeleton className="h-64 w-full" aria-label="Loading your work" />
      ) : deployments.error ? (
        <ErrorState message={deployments.error.message} onRetry={() => void deployments.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={HardHatIcon} title="No work recorded for you yet" />
      ) : (
        <>
          <section aria-labelledby="work-today" className="flex flex-col gap-3">
            <h2 id="work-today" className="text-lg font-medium">
              Today
            </h2>
            {todays.length === 0 ? <p className="text-muted-foreground">Nothing assigned today.</p> : null}
            {todays.map((d) => (
              <WorkCard key={d.id} deployment={d} sectionName={sectionName} />
            ))}
          </section>
          {earlier.length > 0 ? (
            <section aria-labelledby="work-earlier" className="flex flex-col gap-3">
              <h2 id="work-earlier" className="text-lg font-medium">
                Earlier
              </h2>
              {earlier.map((d) => (
                <WorkCard key={d.id} deployment={d} sectionName={sectionName} />
              ))}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
