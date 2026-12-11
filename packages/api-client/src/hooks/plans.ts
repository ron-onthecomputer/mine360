import { useProductionPlans } from "./planning";
import { useWashPlantRuns } from "./stockpiles";
import { useKitchenDay } from "./kitchen";
import { usePayRuns } from "./payroll";
import { useCleanProductionList, useWashPlantDay } from "./wash-plant";

/**
 * The records behind the five plans for one day (ADD-68), shared by the Management Overview, its
 * Plans page and the Executive portal. Each value is undefined while it loads.
 */
export function useFivePlans(date: string, options: { enabled?: boolean; refetchInterval?: number; kitchen?: boolean; pay?: boolean } = {}) {
  const query = { enabled: options.enabled ?? true, refetchInterval: options.refetchInterval ?? 60_000 };
  const plans = useProductionPlans({ from: date, to: date }, query);
  const runs = useWashPlantRuns({ from: date, to: date, limit: 50 }, query);
  const washDay = useWashPlantDay({ date }, query);
  const clean = useCleanProductionList({ from: date, to: date, limit: 20 }, query);
  // ADD-71: the kitchen plan needs kitchen.manage or executive.view; without it the card says so.
  const seesKitchen = options.kitchen ?? true;
  const kitchen = useKitchenDay({ date }, { ...query, enabled: query.enabled && seesKitchen });
  // ADD-74: pay runs need pay.manage or pay.approve; without them the Salary card says so.
  const seesPay = options.pay ?? true;
  const pay = usePayRuns({ limit: 5 }, { ...query, enabled: query.enabled && seesPay });
  const all = [plans, runs, washDay, clean, ...(seesKitchen ? [kitchen] : []), ...(seesPay ? [pay] : [])];
  return {
    orePlan: plans.data ? (plans.data.days.find((d) => d.date === date) ?? null) : undefined,
    washRuns: runs.data?.items,
    washDay: washDay.data,
    clean: clean.data?.items,
    /** null when this role cannot see the kitchen. */
    kitchen: seesKitchen ? kitchen.data : null,
    /** null when this role cannot see pay. */
    payRuns: seesPay ? pay.data?.items : null,
    error: all.find((q) => q.error)?.error ?? null,
    refetch: () => {
      for (const q of all) void q.refetch();
    },
    updatedAt: Math.max(...all.map((q) => q.dataUpdatedAt)),
  };
}
