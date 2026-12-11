/**
 * Role scope v2 endpoints (docs/role-scope.md). All are CONTRACT-PROPOSALs (CQ-31…38); see
 * CONTRACT_QUESTIONS.md. Mutations take an idempotency key (INV-09) and need the server (INV-23),
 * except problem reports, which go through the offline outbox (INV-22).
 */
import {
  AssignmentConfirmation,
  Checklist,
  DashboardSummary,
  DelayNote,
  FuelRequest,
  Inspection,
  MyDay,
  Paginated,
  ProblemReport,
  ShiftCloseCheck,
  ShiftRequest,
  PersonPerformance,
  SafetyRules,
  SiteSettings,
  type AcknowledgeSafetyRulesRequest,
  type CloseShiftRequest,
  type UpdateSafetyRulesRequest,
  type PeoplePerformanceParams,
  type Role,
  type UpdateOperatingRulesRequest,
  type UpdateRolePermissionsRequest,
  type CreateChecklistRequest,
  type CreateFuelRequestRequest,
  type CreateInspectionRequest,
  type CreateShiftRequestRequest,
  type DashboardParams,
  type DelayNoteListParams,
  type EscalateShiftRequestRequest,
  type FuelReceivedRequest,
  type FuelRequestAction,
  type FuelRequestDecisionRequest,
  type FuelRequestListParams,
  type InspectionListParams,
  type ProblemReportListParams,
  type RecordProblemLossRequest,
  type ResolveProblemReportRequest,
  type ShiftCloseParams,
  type ShiftRequestDecisionRequest,
  type ShiftRequestListParams,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

/* -------------------------------------- dashboard ----------------------------------------- */

export function getDashboard(params?: DashboardParams, options?: RequestOptions) {
  return call("GET /dashboard", DashboardSummary, { ...requestConfig(options), method: "get", url: "/dashboard", params });
}

/* ------------------------------------ fuel requests --------------------------------------- */

export function listFuelRequests(params?: FuelRequestListParams, options?: RequestOptions) {
  return call("GET /fuel-requests", Paginated(FuelRequest), { ...requestConfig(options), method: "get", url: "/fuel-requests", params });
}

export function createFuelRequest(body: CreateFuelRequestRequest, options?: RequestOptions) {
  return call("POST /fuel-requests", FuelRequest, { ...requestConfig(options), method: "post", url: "/fuel-requests", data: body });
}

export function decideFuelRequest(id: string, action: FuelRequestAction, body: FuelRequestDecisionRequest, options?: RequestOptions) {
  const config = { ...requestConfig(options), method: "post", url: `/fuel-requests/${seg(id)}/${action}`, data: body } as const;
  return action === "approve"
    ? call("POST /fuel-requests/{id}/approve", FuelRequest, config)
    : call("POST /fuel-requests/{id}/reject", FuelRequest, config);
}

export function confirmFuelReceived(id: string, body: FuelReceivedRequest, options?: RequestOptions) {
  return call("POST /fuel-requests/{id}/received", FuelRequest, {
    ...requestConfig(options),
    method: "post",
    url: `/fuel-requests/${seg(id)}/received`,
    data: body,
  });
}

/* ------------------------------------ shift requests -------------------------------------- */

export function listShiftRequests(params?: ShiftRequestListParams, options?: RequestOptions) {
  return call("GET /shift-requests", Paginated(ShiftRequest), { ...requestConfig(options), method: "get", url: "/shift-requests", params });
}

export function createShiftRequest(body: CreateShiftRequestRequest, options?: RequestOptions) {
  return call("POST /shift-requests", ShiftRequest, { ...requestConfig(options), method: "post", url: "/shift-requests", data: body });
}

export function escalateShiftRequest(id: string, body: EscalateShiftRequestRequest, options?: RequestOptions) {
  return call("POST /shift-requests/{id}/escalate", ShiftRequest, {
    ...requestConfig(options),
    method: "post",
    url: `/shift-requests/${seg(id)}/escalate`,
    data: body,
  });
}

export function decideShiftRequest(id: string, body: ShiftRequestDecisionRequest, options?: RequestOptions) {
  return call("POST /shift-requests/{id}/decision", ShiftRequest, {
    ...requestConfig(options),
    method: "post",
    url: `/shift-requests/${seg(id)}/decision`,
    data: body,
  });
}

/* -------------------------------------- inspections --------------------------------------- */

export function listInspections(params?: InspectionListParams, options?: RequestOptions) {
  return call("GET /inspections", Paginated(Inspection), { ...requestConfig(options), method: "get", url: "/inspections", params });
}

export function createInspection(body: CreateInspectionRequest, options?: RequestOptions) {
  return call("POST /inspections", Inspection, { ...requestConfig(options), method: "post", url: "/inspections", data: body });
}

/* ------------------------------- employee: my day, checklists ----------------------------- */

export function getMyDay(options?: RequestOptions) {
  return call("GET /me/today", MyDay, { ...requestConfig(options), method: "get", url: "/me/today" });
}

export function createChecklist(body: CreateChecklistRequest, options?: RequestOptions) {
  return call("POST /checklists", Checklist, { ...requestConfig(options), method: "post", url: "/checklists", data: body });
}

export function confirmAssignment(deploymentId: string, options?: RequestOptions) {
  return call("POST /deployments/{id}/assignment-confirmation", AssignmentConfirmation, {
    ...requestConfig(options),
    method: "post",
    url: `/deployments/${seg(deploymentId)}/assignment-confirmation`,
    data: {},
  });
}

/* ------------------------------------ problem reports ------------------------------------- */

export function listDelayNotes(params?: DelayNoteListParams, options?: RequestOptions) {
  return call("GET /delay-notes", Paginated(DelayNote), { ...requestConfig(options), method: "get", url: "/delay-notes", params });
}

export function listProblemReports(params?: ProblemReportListParams, options?: RequestOptions) {
  return call("GET /problem-reports", Paginated(ProblemReport), { ...requestConfig(options), method: "get", url: "/problem-reports", params });
}

export function acknowledgeProblemReport(id: string, options?: RequestOptions) {
  return call("POST /problem-reports/{id}/acknowledge", ProblemReport, {
    ...requestConfig(options),
    method: "post",
    url: `/problem-reports/${seg(id)}/acknowledge`,
    data: {},
  });
}

export function getSafetyRules(options?: RequestOptions) {
  return call("GET /safety-rules", SafetyRules, { ...requestConfig(options), method: "get", url: "/safety-rules" });
}

export function updateSafetyRules(body: UpdateSafetyRulesRequest, options?: RequestOptions) {
  return call("PUT /safety-rules", SafetyRules, { ...requestConfig(options), method: "put", url: "/safety-rules", data: body });
}

export function acknowledgeSafetyRules(body: AcknowledgeSafetyRulesRequest, options?: RequestOptions) {
  return call("POST /safety-rules/acknowledge", SafetyRules, { ...requestConfig(options), method: "post", url: "/safety-rules/acknowledge", data: body });
}

/** ADD-77 (CQ-75): the recorded cause, owner and fix of a problem. */
export function recordProblemLoss(id: string, body: RecordProblemLossRequest, options?: RequestOptions) {
  return call("POST /problem-reports/{id}/loss", ProblemReport, { ...requestConfig(options), method: "post", url: `/problem-reports/${seg(id)}/loss`, data: body });
}

export function resolveProblemReport(id: string, body: ResolveProblemReportRequest, options?: RequestOptions) {
  return call("POST /problem-reports/{id}/resolve", ProblemReport, {
    ...requestConfig(options),
    method: "post",
    url: `/problem-reports/${seg(id)}/resolve`,
    data: body,
  });
}

/* -------------------------------------- shift close --------------------------------------- */

export function getShiftCloseCheck(shiftId: string, params: ShiftCloseParams, options?: RequestOptions) {
  return call("GET /shifts/{id}/close-check", ShiftCloseCheck, {
    ...requestConfig(options),
    method: "get",
    url: `/shifts/${seg(shiftId)}/close-check`,
    params,
  });
}

export function closeShift(shiftId: string, body: CloseShiftRequest, options?: RequestOptions) {
  return call("POST /shifts/{id}/close", ShiftCloseCheck, {
    ...requestConfig(options),
    method: "post",
    url: `/shifts/${seg(shiftId)}/close`,
    data: body,
  });
}

/* ------------------------------ people and settings (CQ-42, CQ-43) ------------------------ */

export function listPeoplePerformance(params?: PeoplePerformanceParams, options?: RequestOptions) {
  return call("GET /people/performance", Paginated(PersonPerformance), {
    ...requestConfig(options),
    method: "get",
    url: "/people/performance",
    params,
  });
}

export function getSettings(options?: RequestOptions) {
  return call("GET /settings", SiteSettings, { ...requestConfig(options), method: "get", url: "/settings" });
}

export function updateOperatingRules(body: UpdateOperatingRulesRequest, options?: RequestOptions) {
  return call("PUT /settings/operating-rules", SiteSettings, {
    ...requestConfig(options),
    method: "put",
    url: "/settings/operating-rules",
    data: body,
  });
}

export function updateRolePermissions(role: Role, body: UpdateRolePermissionsRequest, options?: RequestOptions) {
  return call("PUT /settings/roles/{role}", SiteSettings, {
    ...requestConfig(options),
    method: "put",
    url: `/settings/roles/${seg(role)}`,
    data: body,
  });
}
