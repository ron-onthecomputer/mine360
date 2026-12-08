import { z } from "zod";
import {
  Attendance,
  ClockEvent,
  ClockEventBatch,
  Paginated,
  Section,
  OnDutyRow,
  Shift,
  type ClockEventListParams,
  type CreateClockEventBatchRequest,
  type CreateClockEventRequest,
  type CreateShiftRequest,
  type SetShiftTargetsRequest,
  type PageParams,
  type ShiftListParams,
  type UpdateAttendanceRequest,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

export function listShifts(params?: ShiftListParams, options?: RequestOptions) {
  return call("GET /shifts", Paginated(Shift), { ...requestConfig(options), method: "get", url: "/shifts", params });
}

export function createShift(body: CreateShiftRequest, options?: RequestOptions) {
  return call("POST /shifts", Shift, { ...requestConfig(options), method: "post", url: "/shifts", data: body });
}

export function setShiftTargets(shiftId: string, body: SetShiftTargetsRequest, options?: RequestOptions) {
  return call("PUT /shifts/{id}/targets", Shift, { ...requestConfig(options), method: "put", url: `/shifts/${seg(shiftId)}/targets`, data: body });
}

export function getOnDuty(shiftId: string, options?: RequestOptions) {
  return call("GET /shifts/{id}/on-duty", z.array(OnDutyRow), { ...requestConfig(options), method: "get", url: `/shifts/${seg(shiftId)}/on-duty` });
}

export function getShift(shiftId: string, options?: RequestOptions) {
  return call("GET /shifts/{id}", Shift, { ...requestConfig(options), method: "get", url: `/shifts/${seg(shiftId)}` });
}

export function listAttendance(shiftId: string, params?: PageParams, options?: RequestOptions) {
  return call("GET /shifts/{id}/attendance", Paginated(Attendance), {
    ...requestConfig(options),
    method: "get",
    url: `/shifts/${seg(shiftId)}/attendance`,
    params,
  });
}

/** Needs the server (INV-23): never optimistic. */
export function updateAttendance(
  shiftId: string,
  employeeId: string,
  body: UpdateAttendanceRequest,
  options?: RequestOptions,
) {
  return call("PUT /shifts/{id}/attendance/{employee_id}", Attendance, {
    ...requestConfig(options),
    method: "put",
    url: `/shifts/${seg(shiftId)}/attendance/${seg(employeeId)}`,
    data: body,
  });
}

export function createClockEvent(body: CreateClockEventRequest, options?: RequestOptions) {
  return call("POST /clock-events", ClockEvent, { ...requestConfig(options), method: "post", url: "/clock-events", data: body });
}

/** ADD-41: a Site manager clocks several workers in at once (all or nothing). Needs the server (INV-23). */
export function createClockEventBatch(body: CreateClockEventBatchRequest, options?: RequestOptions) {
  return call("POST /clock-events/batch", ClockEventBatch, { ...requestConfig(options), method: "post", url: "/clock-events/batch", data: body });
}

export function listClockEvents(params?: ClockEventListParams, options?: RequestOptions) {
  return call("GET /clock-events", Paginated(ClockEvent), { ...requestConfig(options), method: "get", url: "/clock-events", params });
}

// CONTRACT-PROPOSAL: GET /sections (section names; see CONTRACT_QUESTIONS.md).
export function listSections(params?: PageParams, options?: RequestOptions) {
  return call("GET /sections", Paginated(Section), { ...requestConfig(options), method: "get", url: "/sections", params });
}
