import { shiftOnDate } from "@mine360/domain";
import { useDeploymentEstimatesList, useDeployments, useDeploymentTimelines, useSections, useShifts } from "@mine360/api-client";
import type { Deployment, DeploymentEstimates, DeploymentEvent } from "@mine360/schemas";
import { useMemo } from "react";
import { addDays } from "../lib/dates";

export interface DayDeploymentRow {
  deployment: Deployment;
  events: DeploymentEvent[] | undefined;
  estimates: DeploymentEstimates | undefined;
  eventsError: boolean;
}

/**
 * One day's deployments (via that day's shift), each with its timeline and server estimates.
 * `withEstimates` false skips the estimates requests.
 */
export function useDayDeployments(date: string, { withEstimates = true }: { withEstimates?: boolean } = {}) {
  const shifts = useShifts({ from: date, to: addDays(date, 1) });
  const shift = shiftOnDate(shifts.data?.items ?? [], date);
  const deployments = useDeployments(shift ? { shift_id: shift.id, limit: 200 } : undefined, { enabled: shift !== null });
  const sections = useSections();
  const items = useMemo(
    () => [...(deployments.data?.items ?? [])].sort((a, b) => a.planned_start_at.localeCompare(b.planned_start_at)),
    [deployments.data],
  );
  const ids = useMemo(() => items.map((d) => d.id), [items]);
  const timelines = useDeploymentTimelines(ids);
  const estimates = useDeploymentEstimatesList(withEstimates ? ids : []);

  const rows: DayDeploymentRow[] = items.map((deployment, i) => ({
    deployment,
    events: timelines[i]?.data,
    estimates: estimates[i]?.data,
    eventsError: Boolean(timelines[i]?.error),
  }));
  const sectionName = (id: string) => sections.data?.items.find((s) => s.id === id)?.name ?? id;

  return {
    shift,
    rows,
    limitApplied: deployments.data?.limit_applied ?? null,
    isPending: shifts.isPending || (shift !== null && deployments.isPending),
    error: shifts.error ?? deployments.error ?? null,
    refetch: () => {
      void shifts.refetch();
      void deployments.refetch();
    },
    sectionName,
  };
}
