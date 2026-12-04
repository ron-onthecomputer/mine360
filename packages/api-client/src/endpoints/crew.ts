import {
  ChecklistRow,
  CrewAssignment,
  CrewList,
  CrewTask,
  Paginated,
  Shift,
  ShiftCloseCheck,
  ShiftClosure,
  type AcceptHandoverRequest,
  type AssignCrewRequest,
  type ConfirmCrewListRequest,
  type CreateCrewTaskRequest,
  type CrewTaskParams,
  type SectionParams,
  type ShiftClosureParams,
  type StartShiftRequest,
} from "@mine360/schemas";
import { z } from "zod";
import { call, requestConfig, seg, type RequestOptions } from "../http";

/* ------------------------------- shift hours and handover --------------------------------- */

/** #40: the section's shift actually started (once). */
export function startShift(shiftId: string, body: StartShiftRequest, options?: RequestOptions) {
  return call("POST /shifts/{id}/start", Shift, { ...requestConfig(options), method: "post", url: `/shifts/${seg(shiftId)}/start`, data: body });
}

/** ADD-20: the named person accepts the handover. */
export function acceptHandover(shiftId: string, body: AcceptHandoverRequest, options?: RequestOptions) {
  return call("POST /shifts/{id}/handover/accept", ShiftCloseCheck, {
    ...requestConfig(options),
    method: "post",
    url: `/shifts/${seg(shiftId)}/handover/accept`,
    data: body,
  });
}

export function listShiftClosures(params?: ShiftClosureParams, options?: RequestOptions) {
  return call("GET /shift-closures", Paginated(ShiftClosure), { ...requestConfig(options), method: "get", url: "/shift-closures", params });
}

/* --------------------------------------- crew list ---------------------------------------- */

export function getCrewList(shiftId: string, params: SectionParams, options?: RequestOptions) {
  return call("GET /shifts/{id}/crew", CrewList, { ...requestConfig(options), method: "get", url: `/shifts/${seg(shiftId)}/crew`, params });
}

export function assignCrew(shiftId: string, employeeId: string, body: AssignCrewRequest, options?: RequestOptions) {
  return call("PUT /shifts/{id}/crew/{employee_id}", CrewList, {
    ...requestConfig(options),
    method: "put",
    url: `/shifts/${seg(shiftId)}/crew/${seg(employeeId)}`,
    data: body,
  });
}

export function confirmCrewList(shiftId: string, body: ConfirmCrewListRequest, options?: RequestOptions) {
  return call("POST /shifts/{id}/crew/confirm", CrewList, {
    ...requestConfig(options),
    method: "post",
    url: `/shifts/${seg(shiftId)}/crew/confirm`,
    data: body,
  });
}

/** #24: the worker ticks the machine or job from the crew list. */
export function confirmMyCrewAssignment(shiftId: string, options?: RequestOptions) {
  return call("POST /shifts/{id}/crew/me/confirm", CrewAssignment, { ...requestConfig(options), method: "post", url: `/shifts/${seg(shiftId)}/crew/me/confirm` });
}

/* --------------------------------------- crew tasks --------------------------------------- */

export function listCrewTasks(shiftId: string, params?: CrewTaskParams, options?: RequestOptions) {
  return call("GET /shifts/{id}/tasks", z.array(CrewTask), { ...requestConfig(options), method: "get", url: `/shifts/${seg(shiftId)}/tasks`, params });
}

export function createCrewTask(shiftId: string, body: CreateCrewTaskRequest, options?: RequestOptions) {
  return call("POST /shifts/{id}/tasks", CrewTask, { ...requestConfig(options), method: "post", url: `/shifts/${seg(shiftId)}/tasks`, data: body });
}

export function completeCrewTask(taskId: string, options?: RequestOptions) {
  return call("POST /tasks/{id}/done", CrewTask, { ...requestConfig(options), method: "post", url: `/tasks/${seg(taskId)}/done` });
}

/* ------------------------------------ checklists view ------------------------------------- */

export function getCrewChecklists(shiftId: string, params: SectionParams, options?: RequestOptions) {
  return call("GET /shifts/{id}/checklists", z.array(ChecklistRow), {
    ...requestConfig(options),
    method: "get",
    url: `/shifts/${seg(shiftId)}/checklists`,
    params,
  });
}
