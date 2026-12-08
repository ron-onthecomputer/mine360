import { problemMessage, useDeployments } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare, formatQty, shiftLabel } from "@mine360/domain";
import { Button, EmptyState, ErrorState, PageHeader, panelClass, Skeleton } from "@mine360/ui";
import { CalendarPlusIcon, CalendarXIcon, SendIcon } from "lucide-react";
import { Link } from "react-router";
import { useTodayShift } from "../../shared/hooks/use-today-shift";
import { DeploymentCard } from "../components/deployment-card";
import { QuickActions } from "../components/quick-actions";
import { SectionSummary } from "../components/section-summary";
import { HandoversForMe, ShiftHours } from "../components/shift-hours";

export function ShiftBoardPage() {
  const { shift, mySectionIds, sectionName, isPending, error, refetch, today } = useTodayShift();
  const deployments = useDeployments({ shift_id: shift?.id, limit: 200 }, { enabled: Boolean(shift) });
  const dateLabel = formatHarare(`${today}T12:00:00Z`, "weekday-date");

  const releaseLink = (
    <RequirePermission perm="deployment.release">
      <Button asChild size="lg">
        <Link to="/deployments/release">
          <SendIcon aria-hidden="true" />
          Release a machine
        </Link>
      </Button>
    </RequirePermission>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Shift board"
        description={shift ? `${dateLabel} · ${shiftLabel(shift)} · ${mySectionIds.map(sectionName).join(", ") || "No sections of yours"}` : dateLabel}
        actions={shift ? releaseLink : null}
      />
      <QuickActions />
      <HandoversForMe sectionName={sectionName} />

      {isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : error ? (
        <ErrorState title={problemMessage(error).title} message={problemMessage(error).detail} onRetry={() => void refetch()} />
      ) : !shift ? (
        <EmptyState
          icon={CalendarXIcon}
          title="No shift planned for today"
          description="Plan today's day or night shift for your sections."
        >
            <RequirePermission perm="shift.plan">
              <Button asChild size="lg">
                <Link to="/shift/plan">
                  <CalendarPlusIcon aria-hidden="true" />
                  Plan a shift
                </Link>
              </Button>
            </RequirePermission>
        </EmptyState>
      ) : (
        <>
          <ShiftHours shift={shift} sectionIds={mySectionIds} sectionName={sectionName} />
          <section aria-label="Shift plan" className={panelClass("card", "grid grid-cols-2 gap-3 text-sm")}>
            <div>
              <p className="font-semibold text-muted-foreground">Target (whole shift)</p>
              <p className="tabular text-base font-medium">{formatQty(shift.target_t, "t") ?? "No target set"}</p>
            </div>
            {mySectionIds.map((id) => {
              const target = shift.section_targets.find((t) => t.section_id === id);
              return (
                <div key={id}>
                  <p className="font-semibold text-muted-foreground">Target · {sectionName(id)}</p>
                  <p className="tabular text-base font-medium">{target ? formatQty(target.target_t, "t") : "No section target"}</p>
                </div>
              );
            })}
            <div>
              <p className="font-semibold text-muted-foreground">Planned by</p>
              <p className="text-base font-medium">{shift.planned_by_name}</p>
            </div>
            {shift.notes ? <p className="col-span-2">{shift.notes}</p> : null}
          </section>

          {deployments.isPending ? (
            <Skeleton className="h-48 w-full" />
          ) : deployments.isError ? (
            <ErrorState
              title={problemMessage(deployments.error).title}
              message={problemMessage(deployments.error).detail}
              onRetry={() => void deployments.refetch()}
            />
          ) : (
            mySectionIds.map((sectionId) => {
              const items = deployments.data.items.filter((d) => d.section_id === sectionId);
              return (
                <section key={sectionId} aria-labelledby={`section-${sectionId}`} className="flex flex-col gap-3">
                  <h2 id={`section-${sectionId}`} className="text-lg font-medium">
                    {sectionName(sectionId)}
                  </h2>
                  <SectionSummary
                    shiftId={shift.id}
                    sectionId={sectionId}
                    sectionName={sectionName(sectionId)}
                    targetT={shift.section_targets.find((t) => t.section_id === sectionId)?.target_t ?? null}
                  />
                  {items.length === 0 ? (
                    <EmptyState title="No machines released yet" description="Released machines appear here with their times." />
                  ) : (
                    <ul className="flex flex-col gap-3">
                      {items.map((d) => (
                        <li key={d.id}>
                          <DeploymentCard deployment={d} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })
          )}
        </>
      )}
    </div>
  );
}
