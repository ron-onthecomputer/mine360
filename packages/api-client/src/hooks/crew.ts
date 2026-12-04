import type {
  AssignCrewRequest,
  ChecklistRow,
  CrewAssignment,
  CrewList,
  CrewTask,
  CreateCrewTaskRequest,
  Page,
  Shift,
  ShiftCloseCheck,
  ShiftClosure,
  ShiftClosureParams,
  StartShiftRequest,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import {
  acceptHandover,
  assignCrew,
  completeCrewTask,
  confirmCrewList,
  confirmMyCrewAssignment,
  createCrewTask,
  getCrewChecklists,
  getCrewList,
  listCrewTasks,
  listShiftClosures,
  startShift,
} from "../endpoints/crew";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

// No optimistic updates (INV-23): caches change only after the server accepted the command.

/** #40: record when the section's shift actually started. */
export function useStartShiftMutation(options?: CommandOptions<Shift, IdempotentVariables & { shiftId: string; body: StartShiftRequest }>) {
  return useCommand(
    ({ shiftId, body }, idempotencyKey) => startShift(shiftId, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.shifts.all(), queryKeys.attendance.all(), queryKeys.myDay.all()),
    options,
  );
}

export function useShiftClosures(params?: ShiftClosureParams, options?: QueryOptions<Page<ShiftClosure>>) {
  return useQuery({ ...options, queryKey: queryKeys.shiftClose.closures(params), queryFn: ({ signal }) => listShiftClosures(params, { signal }) });
}

/** ADD-20: the named person accepts the handover. */
export function useAcceptHandoverMutation(options?: CommandOptions<ShiftCloseCheck, IdempotentVariables & { shiftId: string; sectionId: string }>) {
  return useCommand(
    ({ shiftId, sectionId }, idempotencyKey) => acceptHandover(shiftId, { section_id: sectionId }, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.shiftClose.all(), queryKeys.notifications.all()),
    options,
  );
}

export function useCrewList(shiftId: string | null | undefined, sectionId: string | null | undefined, options?: QueryOptions<CrewList>) {
  return useQuery({
    ...options,
    enabled: Boolean(shiftId && sectionId) && (options?.enabled ?? true),
    queryKey: queryKeys.crew.list(shiftId ?? "", sectionId ?? ""),
    queryFn: ({ signal }) => getCrewList(shiftId ?? "", { section_id: sectionId ?? "" }, { signal }),
  });
}

export function useAssignCrewMutation(
  options?: CommandOptions<CrewList, IdempotentVariables & { shiftId: string; employeeId: string; body: AssignCrewRequest }>,
) {
  return useCommand(
    ({ shiftId, employeeId, body }, idempotencyKey) => assignCrew(shiftId, employeeId, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.crew.all(), queryKeys.dashboard.all()),
    options,
  );
}

export function useConfirmCrewListMutation(options?: CommandOptions<CrewList, IdempotentVariables & { shiftId: string; sectionId: string }>) {
  return useCommand(
    ({ shiftId, sectionId }, idempotencyKey) => confirmCrewList(shiftId, { section_id: sectionId }, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.crew.all()),
    options,
  );
}

/** #24: the worker ticks their machine or job. */
export function useConfirmMyCrewAssignmentMutation(options?: CommandOptions<CrewAssignment, IdempotentVariables & { shiftId: string }>) {
  return useCommand(
    ({ shiftId }, idempotencyKey) => confirmMyCrewAssignment(shiftId, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.myDay.all(), queryKeys.crew.all()),
    options,
  );
}

export function useCrewTasks(shiftId: string | null | undefined, sectionId?: string, options?: QueryOptions<CrewTask[]>) {
  const params = sectionId ? { section_id: sectionId } : undefined;
  return useQuery({
    ...options,
    enabled: Boolean(shiftId) && (options?.enabled ?? true),
    queryKey: queryKeys.crew.tasks(shiftId ?? "", sectionId ?? ""),
    queryFn: ({ signal }) => listCrewTasks(shiftId ?? "", params, { signal }),
  });
}

export function useCreateCrewTaskMutation(options?: CommandOptions<CrewTask, IdempotentVariables & { shiftId: string; body: CreateCrewTaskRequest }>) {
  return useCommand(
    ({ shiftId, body }, idempotencyKey) => createCrewTask(shiftId, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.crew.all()),
    options,
  );
}

/** #41: the worker ticks a task done. */
export function useCompleteCrewTaskMutation(options?: CommandOptions<CrewTask, IdempotentVariables & { taskId: string }>) {
  return useCommand(
    ({ taskId }, idempotencyKey) => completeCrewTask(taskId, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.crew.all(), queryKeys.myDay.all()),
    options,
  );
}

/** ADD-18: who completed their checklists, and every "No". */
export function useCrewChecklists(shiftId: string | null | undefined, sectionId: string | null | undefined, options?: QueryOptions<ChecklistRow[]>) {
  return useQuery({
    ...options,
    enabled: Boolean(shiftId && sectionId) && (options?.enabled ?? true),
    queryKey: queryKeys.crew.checklists(shiftId ?? "", sectionId ?? ""),
    queryFn: ({ signal }) => getCrewChecklists(shiftId ?? "", { section_id: sectionId ?? "" }, { signal }),
  });
}
