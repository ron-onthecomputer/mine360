import { formatHarare } from "@mine360/domain";
import type { Deployment, MyDay } from "@mine360/schemas";
import { Card, CardContent, CardHeader, CardTitle, EmptyState, StatusBadge } from "@mine360/ui";
import { HardHatIcon } from "lucide-react";
import type { ReactNode } from "react";

export interface AssignmentCardProps {
  deployment: Deployment | null;
  sectionName: (id: string) => string;
  /** More assignments today besides this one. */
  others: number;
  /** From GET /me/today (CONTRACT-PROPOSAL CQ-35). */
  supervisorName?: string | null;
  workArea?: string | null;
  /** Assignment confirmation (SCP-12). */
  footer?: ReactNode;
  /** #24: the machine or job from the crew list, for workers without a release. */
  crewAssignment?: MyDay["crew_assignment"];
  shiftStartAt?: string | null;
  shiftFinishAt?: string | null;
  /** #40: when the section's shift actually started. */
  shiftStartedAt?: string | null;
}

/** My machine for today: code, section, planned times and status (INV-01: planned times only). */
export function AssignmentCard({
  deployment,
  sectionName,
  others,
  supervisorName,
  workArea,
  footer,
  crewAssignment,
  shiftStartAt,
  shiftFinishAt,
  shiftStartedAt,
}: AssignmentCardProps) {
  if (!deployment && crewAssignment) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Your assignment today</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {crewAssignment.equipment ? <p className="font-mono text-4xl font-bold">{crewAssignment.equipment.code}</p> : null}
          {crewAssignment.task ? <p className="text-xl font-semibold">{crewAssignment.task}</p> : null}
          <dl className="grid grid-cols-label gap-x-4 gap-y-2 text-base">
            {workArea ? (
              <>
                <dt className="text-muted-foreground">Work area</dt>
                <dd className="font-medium">{workArea}</dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">Given by</dt>
            <dd className="font-medium">{crewAssignment.assigned_by_name}</dd>
            {shiftStartAt && shiftFinishAt ? (
              <>
                <dt className="text-muted-foreground">Planned shift</dt>
                <dd className="font-medium tabular-nums">
                  {formatHarare(shiftStartAt, "time")}–{formatHarare(shiftFinishAt, "time")}
                </dd>
              </>
            ) : null}
            {shiftStartedAt ? (
              <>
                <dt className="text-muted-foreground">Shift started</dt>
                <dd className="font-medium tabular-nums">{formatHarare(shiftStartedAt, "time")}</dd>
              </>
            ) : null}
          </dl>
          {footer}
        </CardContent>
      </Card>
    );
  }
  if (!deployment) {
    return (
      <EmptyState
        icon={HardHatIcon}
        title="No machine assigned to you today"
        description="Your supervisor releases machines at the start of the shift. Check again later or ask them."
      />
    );
  }
  const support = deployment.support_equipment.map((s) => s.code).join(", ");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-muted-foreground">Your machine today</span>
          <StatusBadge status={deployment.status} />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="font-mono text-4xl font-bold">{deployment.primary_equipment.code}</p>
        <dl className="grid grid-cols-label gap-x-4 gap-y-2 text-base">
          <dt className="text-muted-foreground">Section</dt>
          <dd className="font-medium">{sectionName(deployment.section_id)}</dd>
          {workArea ? (
            <>
              <dt className="text-muted-foreground">Work area</dt>
              <dd className="font-medium">{workArea}</dd>
            </>
          ) : null}
          {supervisorName ? (
            <>
              <dt className="text-muted-foreground">Supervisor</dt>
              <dd className="font-medium">{supervisorName}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">Planned start</dt>
          <dd className="font-medium tabular-nums">{formatHarare(deployment.planned_start_at, "time")}</dd>
          <dt className="text-muted-foreground">Planned finish</dt>
          <dd className="font-medium tabular-nums">{formatHarare(deployment.planned_finish_at, "time")}</dd>
          {support ? (
            <>
              <dt className="text-muted-foreground">Working with</dt>
              <dd className="font-mono font-medium">{support}</dd>
            </>
          ) : null}
        </dl>
        {deployment.cancel_reason ? <p className="text-sm text-destructive">Cancelled: {deployment.cancel_reason}</p> : null}
        {footer}
        {others > 0 ? (
          <p className="text-sm text-muted-foreground">
            {others === 1 ? "1 more assignment" : `${others} more assignments`} today — see My work.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
