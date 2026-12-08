import type {
  Attendance,
  ClockEvent,
  ClockEventBatch,
  ClockEventListParams,
  CreateClockEventBatchRequest,
  CreateClockEventRequest,
  CreateShiftRequest,
  Page,
  PageParams,
  Section,
  OnDutyRow,
  SetShiftTargetsRequest,
  Shift,
  ShiftListParams,
  UpdateAttendanceRequest,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import {
  createClockEvent,
  createClockEventBatch,
  createShift,
  getOnDuty,
  getShift,
  setShiftTargets,
  listAttendance,
  listClockEvents,
  listSections,
  listShifts,
  updateAttendance,
} from "../endpoints/shifts";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useShifts(params?: ShiftListParams, options?: QueryOptions<Page<Shift>>) {
  return useQuery({ ...options, queryKey: queryKeys.shifts.list(params), queryFn: ({ signal }) => listShifts(params, { signal }) });
}

/** Section names change rarely: cached for 30 minutes. */
export function useSections(params?: PageParams, options?: QueryOptions<Page<Section>>) {
  return useQuery({
    staleTime: 30 * 60_000,
    ...options,
    queryKey: queryKeys.sections.list(params),
    queryFn: ({ signal }) => listSections(params, { signal }),
  });
}

export function useShift(shiftId: string, options?: QueryOptions<Shift>) {
  return useQuery({ ...options, queryKey: queryKeys.shifts.detail(shiftId), queryFn: ({ signal }) => getShift(shiftId, { signal }) });
}

export function useAttendance(shiftId: string, params?: PageParams, options?: QueryOptions<Page<Attendance>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.attendance.list(shiftId, params),
    queryFn: ({ signal }) => listAttendance(shiftId, params, { signal }),
  });
}

export function useClockEvents(params?: ClockEventListParams, options?: QueryOptions<Page<ClockEvent>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.clockEvents.list(params),
    queryFn: ({ signal }) => listClockEvents(params, { signal }),
  });
}

/** Who is working, late, not in yet or finished (ADD-16). */
export function useOnDuty(shiftId: string | null | undefined, options?: QueryOptions<OnDutyRow[]>) {
  return useQuery({
    ...options,
    enabled: Boolean(shiftId) && (options?.enabled ?? true),
    queryKey: [...queryKeys.attendance.shift(shiftId ?? ""), "on-duty"],
    queryFn: ({ signal }) => getOnDuty(shiftId ?? "", { signal }),
  });
}

export interface SetShiftTargetsVariables extends IdempotentVariables {
  shiftId: string;
  body: SetShiftTargetsRequest;
}

/** The Project Manager's targets (ADD-17). */
export function useSetShiftTargetsMutation(options?: CommandOptions<Shift, SetShiftTargetsVariables>) {
  return useCommand(
    ({ shiftId, body }, idempotencyKey) => setShiftTargets(shiftId, body, { idempotencyKey }),
    (queryClient, shift) => {
      queryClient.setQueryData(queryKeys.shifts.detail(shift.id), shift);
      return invalidate(queryClient, queryKeys.shifts.lists(), queryKeys.dashboard.all());
    },
    options,
  );
}

export interface CreateShiftVariables extends IdempotentVariables {
  body: CreateShiftRequest;
}

export function useCreateShiftMutation(options?: CommandOptions<Shift, CreateShiftVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createShift(body, { idempotencyKey }),
    (queryClient, shift) => {
      queryClient.setQueryData(queryKeys.shifts.detail(shift.id), shift);
      return invalidate(queryClient, queryKeys.shifts.lists());
    },
    options,
  );
}

export interface UpdateAttendanceVariables extends IdempotentVariables {
  shiftId: string;
  employeeId: string;
  body: UpdateAttendanceRequest;
}

/** Attendance changes need the server (INV-23); the cache changes only after it accepts. */
export function useUpdateAttendanceMutation(options?: CommandOptions<Attendance, UpdateAttendanceVariables>) {
  return useCommand(
    ({ shiftId, employeeId, body }, idempotencyKey) => updateAttendance(shiftId, employeeId, body, { idempotencyKey }),
    (queryClient, _data, { shiftId }) =>
      invalidate(queryClient, queryKeys.attendance.shift(shiftId), queryKeys.overview.all()),
    options,
  );
}

export interface CreateClockEventVariables extends IdempotentVariables {
  body: CreateClockEventRequest;
}

/** Self clock-in (flag employee_self_clock) or a Site manager clocking a worker in/out (ADD-40). */
export function useCreateClockEventMutation(options?: CommandOptions<ClockEvent, CreateClockEventVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createClockEvent(body, { idempotencyKey }),
    // Attendance rows embed clock_in/clock_out and the mark a clock-in sets; the dashboard counts them.
    (queryClient) =>
      invalidate(queryClient, queryKeys.clockEvents.all(), queryKeys.attendance.all(), queryKeys.myDay.all(), queryKeys.dashboard.all()),
    options,
  );
}

export interface CreateClockEventBatchVariables extends IdempotentVariables {
  body: CreateClockEventBatchRequest;
}

/** ADD-41 "Mark all present": clocks several workers in at once. */
export function useCreateClockEventBatchMutation(options?: CommandOptions<ClockEventBatch, CreateClockEventBatchVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createClockEventBatch(body, { idempotencyKey }),
    (queryClient) => invalidate(queryClient, queryKeys.clockEvents.all(), queryKeys.attendance.all(), queryKeys.dashboard.all()),
    options,
  );
}
