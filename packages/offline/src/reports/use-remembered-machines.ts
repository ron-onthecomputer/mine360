import { useEffect, useMemo } from "react";
import type { MachineOption } from "./problem-report-form";

/**
 * The last machine list this user saw, so a breakdown can name its machine with no signal (ADD-03,
 * INV-22). Kept per user: another user on the same phone never gets it.
 */
export function useRememberedMachines(userId: string | undefined, machines: readonly MachineOption[] | undefined): readonly MachineOption[] {
  const key = userId ? `mine360-machines-${userId}` : null;
  useEffect(() => {
    if (!key || !machines || machines.length === 0) return;
    try {
      localStorage.setItem(key, JSON.stringify(machines.map(({ id, code }) => ({ id, code }))));
    } catch {
      // Storage full or blocked: the list is simply not remembered.
    }
  }, [key, machines]);
  return useMemo(() => {
    if (machines) return machines;
    if (!key) return [];
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(saved)
        ? saved.filter((m): m is MachineOption => typeof m?.id === "string" && typeof m?.code === "string")
        : [];
    } catch {
      return [];
    }
  }, [key, machines]);
}
