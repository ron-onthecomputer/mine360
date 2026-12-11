import { problemMessage } from "@mine360/api-client";
import { formatHarare, harareToday } from "@mine360/domain";
import { ErrorState, FivePlans, PageHeader } from "@mine360/ui";
import { MANAGER_PLAN_LINKS, useTodayPlans } from "./use-today-plans";

/** Plans › Today's plans (ADD-68): one entry point for the five plans, in production order. */
export function PlansPage() {
  const today = harareToday();
  const plans = useTodayPlans(today);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Today's plans"
      />
      {plans.error ? (
        <ErrorState title={problemMessage(plans.error).title} message={problemMessage(plans.error).detail} onRetry={plans.refetch} />
      ) : (
        <FivePlans orePlan={plans.orePlan} washRuns={plans.washRuns} washDay={plans.washDay} clean={plans.clean} kitchen={plans.kitchen} payRuns={plans.payRuns} links={MANAGER_PLAN_LINKS} />
      )}
      {plans.updatedAt > 0 ? <p className="text-xs text-muted-foreground">Last updated {formatHarare(new Date(plans.updatedAt).toISOString(), "time")}</p> : null}
    </div>
  );
}
