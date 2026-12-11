import { problemMessage, useFivePlans } from "@mine360/api-client";
import { harareToday } from "@mine360/domain";
import { ErrorState, FivePlans, PageHeader } from "@mine360/ui";

/**
 * Plans › The five plans (ADD-68, ADD-83), read only: the Executive sees the status, responsible
 * person and target of each plan; the Site manager edits them in Management. Plans not built yet
 * say "Not set up".
 */
export function PlansPage() {
  const today = harareToday();
  const plans = useFivePlans(today, { refetchInterval: 120_000 });
  const error = plans.error;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="The five plans"
        description="Today: ore extraction → stockpile → wash plant → gold recovery and cleaning, with kitchen and salary supporting them."
      />
      {error ? (
        <ErrorState title={problemMessage(error).title} message={problemMessage(error).detail} onRetry={plans.refetch} />
      ) : (
        <FivePlans
          orePlan={plans.orePlan}
          washRuns={plans.washRuns}
          washDay={plans.washDay}
          clean={plans.clean}
          kitchen={plans.kitchen}
          payRuns={plans.payRuns}
          links={{ ore: `/plan?date=${today}`, gold: "/production", clean: "/production", pay: "/pay" }}
        />
      )}
    </div>
  );
}
