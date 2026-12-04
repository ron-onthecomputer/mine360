import { useClockEvents, useDeployments, useSections } from "@mine360/api-client";
import { useMe } from "@mine360/auth";
import { harareLocalToIso, harareToday, isoToHarareLocal } from "@mine360/domain";
import type { ClockEvent, Deployment } from "@mine360/schemas";
import { useMemo } from "react";

/** Harare calendar date (YYYY-MM-DD) of an instant. */
export const harareDateOf = (iso: string) => isoToHarareLocal(iso).slice(0, 10);

const ACTIVE: Deployment["status"][] = ["released", "departed", "working", "paused", "finished"];

/** The deployment to show on Today: the one in progress, else the next planned, else the last one. */
export function pickTodayDeployment(deployments: readonly Deployment[]): Deployment | null {
  const sorted = [...deployments].sort((a, b) => a.planned_start_at.localeCompare(b.planned_start_at));
  return sorted.find((d) => ACTIVE.includes(d.status)) ?? sorted.find((d) => d.status !== "cancelled" && d.status !== "returned") ?? sorted.at(-1) ?? null;
}

/** My deployments (the server returns only mine for an employee) and my clock events for a period. */
export function useMyDay(daysBack = 0) {
  const me = useMe();
  const today = harareToday();
  const from = useMemo(() => {
    const start = new Date(harareLocalToIso(`${today}T00:00`));
    start.setUTCDate(start.getUTCDate() - daysBack);
    return start.toISOString();
  }, [today, daysBack]);
  const deployments = useDeployments({ limit: 200 });
  const clock = useClockEvents(me ? { employee_id: me.id, from, limit: 200 } : undefined, { enabled: me !== null });
  const sections = useSections();

  const todays = useMemo(
    () => (deployments.data?.items ?? []).filter((d) => harareDateOf(d.planned_start_at) === today),
    [deployments.data, today],
  );
  const clockEvents: ClockEvent[] = useMemo(
    () => [...(clock.data?.items ?? [])].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at)),
    [clock.data],
  );
  const sectionName = (id: string) => sections.data?.items.find((s) => s.id === id)?.name ?? id;

  return { me, today, fromDate: harareDateOf(from), deployments, todays, clock, clockEvents, sectionName };
}
