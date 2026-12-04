import { useSections, useShifts } from "@mine360/api-client";
import { useMe } from "@mine360/auth";
import { currentShift, harareToday } from "@mine360/domain";
import { SITE_WIDE_ROLES } from "@mine360/schemas";
import { useMemo } from "react";

const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * The current shift (running now, else today's day shift) (Africa/Harare date) and the sections of it this user works in. Section names
 * come from GET /sections (CONTRACT-PROPOSAL).
 */
export function useTodayShift() {
  const me = useMe();
  const today = harareToday();
  // From yesterday: a night shift that started yesterday may still be running (ADD-10).
  const shifts = useShifts({ from: addDays(today, -1) });
  const sections = useSections();

  const shift = currentShift(shifts.data?.items ?? []);
  const mySectionIds = useMemo(() => {
    if (!shift || !me) return [];
    const siteWide = SITE_WIDE_ROLES.includes(me.role);
    return shift.section_ids.filter((id) => siteWide || me.section_ids.includes(id));
  }, [shift, me]);
  const sectionName = (id: string) => sections.data?.items.find((s) => s.id === id)?.name ?? id;

  return {
    today,
    shift,
    mySectionIds,
    sectionName,
    isPending: shifts.isPending,
    error: shifts.error,
    refetch: shifts.refetch,
  };
}
