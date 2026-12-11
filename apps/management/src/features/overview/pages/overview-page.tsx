import { problemMessage, useDashboard, useReportSummary, useShifts } from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { formatHarare, harareToday } from "@mine360/domain";
import { FORECAST_HOURS } from "@mine360/schemas";
import { DashboardStep as DashboardSection, ErrorState, EvidenceLink, FivePlans, PageHeader, Skeleton } from "@mine360/ui";
import { SirenIcon } from "lucide-react";
import { useSearchParams } from "react-router";
import { addDays } from "../../shared/lib/dates";
import { MANAGER_PLAN_LINKS, useTodayPlans } from "../../plans/use-today-plans";
import { NeedsAction } from "../components/needs-action";
import { ProductionResources } from "../components/production-resources";
import { Readiness } from "../components/readiness";
import { TasksNow } from "../components/tasks-now";
import { TodaysDeployments } from "../components/todays-deployments";

const DEFAULT_HOURS = 4;

function hoursFrom(params: URLSearchParams): number {
  const n = Number(params.get("hours"));
  return (FORECAST_HOURS as readonly number[]).includes(n) ? n : DEFAULT_HOURS;
}

function updatedLabel(at: number): string | null {
  return at > 0 ? `Last updated ${formatHarare(new Date(at).toISOString(), "time")}` : null;
}

/**
 * The Site manager's Overview (ADD-82), in the order the day happens: 1 today's readiness, 2 the
 * five plans, 3 work happening now, 4 production and resources, 5 what needs the manager's action.
 * Critical problems are flagged at the top and listed in step 5 (SCP-01). All figures come from the
 * server and open their records (SCP-02); the full map, camera tables, finance totals and director
 * reports live on their own pages.
 */
export function OverviewPage() {
  const canSeeShifts = usePermission("shift.view");
  const canSeeReports = usePermission("report.view");
  const [params, setParams] = useSearchParams();
  const hours = hoursFrom(params);
  const today = harareToday();
  const dashboard = useDashboard({ date: today, forecast_hours: hours }, { refetchInterval: 60_000, placeholderData: (previous) => previous });
  // The shift list's `to` is exclusive, like the other day ranges.
  const shifts = useShifts({ from: today, to: addDays(today, 1) }, { enabled: canSeeShifts });
  const report = useReportSummary({ from: today, to: addDays(today, 1) }, { enabled: canSeeReports, refetchInterval: 120_000 });
  const plans = useTodayPlans(today);
  // ADD-75: the shift on now (else today's first) for people's timed tasks.
  const todayShifts = shifts.data?.items ?? [];
  const nowIso = new Date().toISOString();
  const todayShiftId = (todayShifts.find((s) => s.starts_at <= nowIso && nowIso < s.ends_at) ?? todayShifts[0])?.id;
  const setHours = (h: number) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("hours", String(h));
        return next;
      },
      { replace: true },
    );

  const summary = dashboard.data;
  const critical = summary?.attention.filter((a) => a.severity === "critical").length ?? 0;
  const dateLabel = formatHarare(`${today}T10:00:00Z`, "weekday-date");

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Overview"
        description={
          <>
            Riverbed today, in the order the day happens.{" "}
            {updatedLabel(dashboard.dataUpdatedAt) ? <span className="text-xs">{updatedLabel(dashboard.dataUpdatedAt)}.</span> : null}
          </>
        }
        className="pb-0"
      />

      {critical > 0 ? (
        <a
          href="#needs-action"
          className="flex min-h-11 items-center gap-2 border-l-4 border-l-destructive bg-danger-soft px-4 py-2 font-semibold text-danger-soft-foreground underline-offset-4 hover:underline"
        >
          <SirenIcon aria-hidden="true" className="size-5 shrink-0" />
          {critical} critical {critical === 1 ? "problem needs" : "problems need"} you: see Needs your action
        </a>
      ) : null}

      {dashboard.isPending ? (
        <div className="grid gap-4 md:grid-cols-2" role="status" aria-label="Loading the dashboard">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} shape="card" className="h-40 w-full" />
          ))}
        </div>
      ) : !summary ? (
        <ErrorState
          title={problemMessage(dashboard.error).title}
          message={problemMessage(dashboard.error).detail}
          onRetry={() => void dashboard.refetch()}
        />
      ) : (
        <>
          <DashboardSection step={1} title="Today's readiness" description="The date and shifts, weather, people, machines and what today's work is short of.">
            <Readiness summary={summary} shifts={shifts.data?.items.filter((s) => s.date === today)} dateLabel={dateLabel} date={today} />
          </DashboardSection>

          <DashboardSection
            step={2}
            title="Today's five plans"
            description={
              <>
                Ore → stockpile → wash plant → clean production, with kitchen and salary supporting them. <EvidenceLink to="/plans">All plans</EvidenceLink>
              </>
            }
          >
            {plans.error ? (
              <ErrorState title={problemMessage(plans.error).title} message={problemMessage(plans.error).detail} onRetry={plans.refetch} />
            ) : (
              <FivePlans orePlan={plans.orePlan} washRuns={plans.washRuns} washDay={plans.washDay} clean={plans.clean} kitchen={plans.kitchen} payRuns={plans.payRuns} links={MANAGER_PLAN_LINKS} />
            )}
          </DashboardSection>

          {canSeeShifts ? (
            <DashboardSection
              step={3}
              title="Work happening now"
              description={
                <>
                  Machines out today with their operator, scheduled hours and status, then people's timed tasks. Every task is in <EvidenceLink to="/shift/crew">Crew and tasks</EvidenceLink>.
                </>
              }
            >
              <TodaysDeployments />
              <TasksNow shiftId={todayShiftId} />
            </DashboardSection>
          ) : null}

          <DashboardSection step={4} title="Production and resources" description="Output against the plan and its forecast, fuel planned, issued and used, and the monitoring exceptions.">
            <ProductionResources summary={summary} hours={hours} onHoursChange={setHours} report={report.data} />
          </DashboardSection>

          <DashboardSection step={5} id="needs-action" title="Needs your action" description="Problems first (critical, then warnings), then the records and requests waiting for you.">
            <NeedsAction summary={summary} />
          </DashboardSection>
        </>
      )}
    </div>
  );
}
