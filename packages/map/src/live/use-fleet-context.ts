import { useDeployments, useShifts } from "@mine360/api-client";
import { currentShift, harareToday } from "@mine360/domain";
import type { Deployment, DeploymentStatus } from "@mine360/schemas";
import { useMemo } from "react";

/** A machine is "out" on a deployment from release until it is back (INV-01: these are separate events). */
export const ACTIVE_DEPLOYMENT_STATUSES: readonly DeploymentStatus[] = ["released", "departed", "working", "paused", "finished"];

export interface FleetContext {
  /** Machines the view may show; null = the whole site. */
  allowedIds: ReadonlySet<string> | null;
  /** The active deployment of each machine (as primary or support). */
  activeDeploymentByEquipment: ReadonlyMap<string, Deployment>;
  isPending: boolean;
  error: Error | null;
}

/**
 * Today's deployments, for the "active deployment" link and the section scope. With
 * `sectionIds`, only machines deployed today in those sections are shown (supervisor view);
 * without, the whole site (management).
 */
export function useFleetContext(sectionIds?: readonly string[]): FleetContext {
  const today = harareToday();
  const shifts = useShifts({ from: today });
  const shift = currentShift(shifts.data?.items ?? []);
  const deployments = useDeployments(shift ? { shift_id: shift.id, limit: 200 } : undefined, {
    enabled: shift !== null,
    refetchInterval: 60_000,
  });

  const items = deployments.data?.items;
  const sectionKey = sectionIds?.join(",");
  return useMemo(() => {
    const list = (items ?? []).filter((d) => d.status !== "cancelled");
    const active = new Map<string, Deployment>();
    for (const d of list) {
      if (!ACTIVE_DEPLOYMENT_STATUSES.includes(d.status)) continue;
      for (const id of [d.primary_equipment.id, ...d.support_equipment.map((s) => s.id)]) if (!active.has(id)) active.set(id, d);
    }
    let allowed: Set<string> | null = null;
    if (sectionKey !== undefined) {
      const sections = new Set(sectionKey ? sectionKey.split(",") : []);
      allowed = new Set();
      for (const d of list) {
        if (!sections.has(d.section_id)) continue;
        allowed.add(d.primary_equipment.id);
        for (const s of d.support_equipment) allowed.add(s.id);
      }
    }
    return {
      allowedIds: allowed,
      activeDeploymentByEquipment: active,
      isPending: shifts.isPending || (shift !== null && deployments.isPending),
      error: shifts.error ?? deployments.error ?? null,
    };
  }, [items, sectionKey, shifts.isPending, shifts.error, shift, deployments.isPending, deployments.error]);
}
