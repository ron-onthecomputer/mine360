import { problemMessage, useMyDayQuery } from "@mine360/api-client";
import { useMe } from "@mine360/auth";
import {
  ACTION_TILE_CLASS,
  ErrorState,
  PageHeader,
  Skeleton,
} from "@mine360/ui";
import { ClipboardListIcon, MessageSquareWarningIcon } from "lucide-react";
import { Link } from "react-router";
import { pickTodayDeployment, useMyDay } from "../../shared/hooks/use-my-day";
import { AssignmentCard } from "../components/assignment-card";
import { EndChecklistCard, StartChecklistCard } from "../components/checklists";
import { ClockCard } from "../components/clock-card";
import { WaitingClockCard } from "../components/waiting-clock-card";
import { MyReportsCard, SafetyRulesCard } from "../components/safety-parts";
import {
  AssignmentConfirmation,
  CrewAssignmentConfirmation,
  MyAlertsCard,
  ProgressCard,
  ShiftStatus,
  TaskPlanCard,
  TasksCard,
} from "../components/my-day-parts";

const LINK = ACTION_TILE_CLASS;

/**
 * Today (docs/role-scope.md §3.1): my status, the Safety stop, my clock-in (by my manager, ADD-40), my assignment with
 * supervisor and work area, tasks, safety checklist, progress, alerts, end-of-shift handover and
 * the request / report buttons. No finances or other people's records.
 */
export function TodayPage() {
  const me = useMe();
  const { todays, deployments, clock, clockEvents, sectionName, today } =
    useMyDay();
  const day = useMyDayQuery({ refetchInterval: 60_000 });
  const current = pickTodayDeployment(todays);
  const myDay = day.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Today"
        description="Your machine, your checklists and your shift."
      />
      {me && myDay ? (
        <ShiftStatus name={me.name} status={myDay.shift_status} />
      ) : null}
      {/* ADD-40: self clock-in only when the employee_self_clock flag is on; else the manager clocks me in. */}
      {myDay?.self_clock ? (
        <ClockCard events={clockEvents} loading={clock.isPending} />
      ) : (
        <WaitingClockCard events={clockEvents} loading={clock.isPending || day.isPending} />
      )}
      {deployments.isPending ? (
        <Skeleton
          className="h-48 w-full"
          aria-label="Loading your assignment"
        />
      ) : deployments.error ? (
        <ErrorState
          message={deployments.error.message}
          onRetry={() => void deployments.refetch()}
        />
      ) : (
        <AssignmentCard
          key={today}
          deployment={current}
          sectionName={sectionName}
          others={Math.max(0, todays.length - 1)}
          supervisorName={myDay?.supervisor_name}
          workArea={myDay?.work_area_name}
          crewAssignment={myDay?.crew_assignment}
          shiftStartAt={myDay?.shift_start_at}
          shiftFinishAt={myDay?.shift_finish_at}
          shiftStartedAt={myDay?.shift_started_at}
          footer={
            !current && myDay?.crew_assignment && myDay.shift_id ? (
              <CrewAssignmentConfirmation shiftId={myDay.shift_id} confirmedAt={myDay.crew_assignment.confirmed_at} />
            ) : current && myDay && current.status !== "cancelled" ? (
              <AssignmentConfirmation
                deploymentId={current.id}
                confirmedAt={
                  myDay.deployment_id === current.id
                    ? myDay.assignment_confirmed_at
                    : null
                }
              />
            ) : null
          }
        />
      )}

      {day.isPending ? (
        <Skeleton className="h-40 w-full" aria-label="Loading your day" />
      ) : day.error ? (
        <ErrorState
          title={problemMessage(day.error).title}
          message={problemMessage(day.error).detail}
          onRetry={() => void day.refetch()}
        />
      ) : (
        <>
          <TasksCard tasks={day.data.tasks} />
          {day.data.task_plan && day.data.task_plan.length > 0 ? <TaskPlanCard tasks={day.data.task_plan} /> : null}
          {day.data.shift_id ? (
            <StartChecklistCard
              shiftId={day.data.shift_id}
              deploymentId={day.data.deployment_id}
              done={day.data.checklists.start_of_shift}
            />
          ) : null}
          {day.data.progress ? (
            <ProgressCard progress={day.data.progress} />
          ) : null}
          <MyAlertsCard alerts={day.data.alerts} />
          <MyReportsCard />
          <SafetyRulesCard />
          {day.data.shift_id ? (
            <EndChecklistCard
              shiftId={day.data.shift_id}
              deploymentId={day.data.deployment_id}
              done={day.data.checklists.end_of_shift}
              startDone={Boolean(day.data.checklists.start_of_shift)}
              defaultHandover={day.data.supervisor_name}
            />
          ) : null}
        </>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <Link to="/requests" className={LINK}>
          <ClipboardListIcon aria-hidden="true" className="size-6" />
          Request food, PPE, tools or help
        </Link>
        <Link to="/report-problem" className={LINK}>
          <MessageSquareWarningIcon aria-hidden="true" className="size-6" />
          Report a problem (works without signal)
        </Link>
      </div>
    </div>
  );
}
