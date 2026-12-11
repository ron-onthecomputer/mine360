import { useFivePlans } from "@mine360/api-client";
import { usePermission } from "@mine360/auth";

/** Today's records behind the five plans (ADD-68). */
export function useTodayPlans(date: string) {
  const canSeeProduction = usePermission("production.view");
  const canSeeKitchen = usePermission("kitchen.manage");
  const canSeePay = usePermission(["pay.manage", "pay.approve"]);
  return useFivePlans(date, { enabled: canSeeProduction, kitchen: canSeeKitchen, pay: canSeePay });
}

/** The Site manager's links: each next action opens its form or record. */
export const MANAGER_PLAN_LINKS = {
  ore: "/production",
  orePlanMissing: "/production",
  wash: "/production/wash-plant",
  gold: "/production/funnel",
  clean: "/production/clean",
  kitchen: "/kitchen",
  pay: "/pay",
};
