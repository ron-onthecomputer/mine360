import type {
  AssignmentConfirmation,
  Checklist,
  CloseShiftRequest,
  CreateChecklistRequest,
  CreateFuelRequestRequest,
  CreateInspectionRequest,
  CreateShiftRequestRequest,
  DashboardParams,
  DashboardSummary,
  DelayNote,
  DelayNoteListParams,
  EscalateShiftRequestRequest,
  FuelReceivedRequest,
  FuelRequest,
  FuelRequestAction,
  FuelRequestDecisionRequest,
  FuelRequestListParams,
  Inspection,
  InspectionListParams,
  MyDay,
  Page,
  ProblemReport,
  ProblemReportListParams,
  RecordProblemLossRequest,
  ResolveProblemReportRequest,
  PeoplePerformanceParams,
  PersonPerformance,
  SafetyRules,
  UpdateSafetyRulesRequest,
  AcknowledgeSafetyRulesRequest,
  Role,
  SiteSettings,
  UpdateOperatingRulesRequest,
  UpdateRolePermissionsRequest,
  ShiftCloseCheck,
  ShiftCloseParams,
  ShiftRequest,
  ShiftRequestDecisionRequest,
  ShiftRequestListParams,
} from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import {
  acknowledgeProblemReport,
  acknowledgeSafetyRules,
  closeShift,
  getSafetyRules,
  updateSafetyRules,
  confirmAssignment,
  confirmFuelReceived,
  createChecklist,
  createFuelRequest,
  createInspection,
  createShiftRequest,
  decideFuelRequest,
  decideShiftRequest,
  escalateShiftRequest,
  getDashboard,
  getMyDay,
  getShiftCloseCheck,
  listDelayNotes,
  listFuelRequests,
  listInspections,
  listProblemReports,
  getSettings,
  listPeoplePerformance,
  listShiftRequests,
  recordProblemLoss,
  resolveProblemReport,
  updateOperatingRules,
  updateRolePermissions,
} from "../endpoints/operations";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

/* --------------------------------------- queries ------------------------------------------ */

export function useDashboard(params?: DashboardParams, options?: QueryOptions<DashboardSummary>) {
  return useQuery({ ...options, queryKey: queryKeys.dashboard.summary(params), queryFn: ({ signal }) => getDashboard(params, { signal }) });
}

export function useFuelRequests(params?: FuelRequestListParams, options?: QueryOptions<Page<FuelRequest>>) {
  return useQuery({ ...options, queryKey: queryKeys.fuelRequests.list(params), queryFn: ({ signal }) => listFuelRequests(params, { signal }) });
}

export function useShiftRequests(params?: ShiftRequestListParams, options?: QueryOptions<Page<ShiftRequest>>) {
  return useQuery({ ...options, queryKey: queryKeys.shiftRequests.list(params), queryFn: ({ signal }) => listShiftRequests(params, { signal }) });
}

export function useInspections(params?: InspectionListParams, options?: QueryOptions<Page<Inspection>>) {
  return useQuery({ ...options, queryKey: queryKeys.inspections.list(params), queryFn: ({ signal }) => listInspections(params, { signal }) });
}

export function useDelayNotes(params?: DelayNoteListParams, options?: QueryOptions<Page<DelayNote>>) {
  return useQuery({ ...options, queryKey: queryKeys.delayNotes.list(params), queryFn: ({ signal }) => listDelayNotes(params, { signal }) });
}

export function useProblemReports(params?: ProblemReportListParams, options?: QueryOptions<Page<ProblemReport>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.problemReports.list(params),
    queryFn: ({ signal }) => listProblemReports(params, { signal }),
  });
}

export function useMyDayQuery(options?: QueryOptions<MyDay>) {
  return useQuery({ ...options, queryKey: queryKeys.myDay.all(), queryFn: ({ signal }) => getMyDay({ signal }) });
}

export function useShiftCloseCheck(shiftId: string | null | undefined, params: ShiftCloseParams, options?: QueryOptions<ShiftCloseCheck>) {
  return useQuery({
    ...options,
    enabled: Boolean(shiftId && params.section_id) && (options?.enabled ?? true),
    queryKey: queryKeys.shiftClose.check(shiftId ?? "", params),
    queryFn: ({ signal }) => getShiftCloseCheck(shiftId ?? "", params, { signal }),
  });
}

/* -------------------------------------- commands ------------------------------------------ */
// No optimistic updates (INV-23): caches change only after the server accepted the command.

export interface CreateFuelRequestVariables extends IdempotentVariables {
  body: CreateFuelRequestRequest;
}

export function useCreateFuelRequestMutation(options?: CommandOptions<FuelRequest, CreateFuelRequestVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createFuelRequest(body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.fuelRequests.all(), queryKeys.dashboard.all(), queryKeys.notifications.all(), queryKeys.shiftClose.all()),
    options,
  );
}

export interface DecideFuelRequestVariables extends IdempotentVariables {
  fuelRequestId: string;
  action: FuelRequestAction;
  body: FuelRequestDecisionRequest;
}

export function useDecideFuelRequestMutation(options?: CommandOptions<FuelRequest, DecideFuelRequestVariables>) {
  return useCommand(
    ({ fuelRequestId, action, body }, idempotencyKey) => decideFuelRequest(fuelRequestId, action, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.fuelRequests.all(), queryKeys.dashboard.all(), queryKeys.shiftClose.all(), queryKeys.executive.all()),
    options,
  );
}

export interface FuelReceivedVariables extends IdempotentVariables {
  fuelRequestId: string;
  body: FuelReceivedRequest;
}

export function useConfirmFuelReceivedMutation(options?: CommandOptions<FuelRequest, FuelReceivedVariables>) {
  return useCommand(
    ({ fuelRequestId, body }, idempotencyKey) => confirmFuelReceived(fuelRequestId, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.fuelRequests.all(), queryKeys.dashboard.all(), queryKeys.shiftClose.all()),
    options,
  );
}

export interface CreateShiftRequestVariables extends IdempotentVariables {
  body: CreateShiftRequestRequest;
}

export function useCreateShiftRequestMutation(options?: CommandOptions<ShiftRequest, CreateShiftRequestVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createShiftRequest(body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.shiftRequests.all(), queryKeys.dashboard.all(), queryKeys.shiftClose.all()),
    options,
  );
}

export interface EscalateShiftRequestVariables extends IdempotentVariables {
  shiftRequestId: string;
  body: EscalateShiftRequestRequest;
}

export function useEscalateShiftRequestMutation(options?: CommandOptions<ShiftRequest, EscalateShiftRequestVariables>) {
  return useCommand(
    ({ shiftRequestId, body }, idempotencyKey) => escalateShiftRequest(shiftRequestId, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.shiftRequests.all(), queryKeys.dashboard.all(), queryKeys.shiftClose.all()),
    options,
  );
}

export interface DecideShiftRequestVariables extends IdempotentVariables {
  shiftRequestId: string;
  body: ShiftRequestDecisionRequest;
}

export function useDecideShiftRequestMutation(options?: CommandOptions<ShiftRequest, DecideShiftRequestVariables>) {
  return useCommand(
    ({ shiftRequestId, body }, idempotencyKey) => decideShiftRequest(shiftRequestId, body, { idempotencyKey }),
    // Approving a request with a value also creates a cash request (ADD-11).
    (qc) => invalidate(qc, queryKeys.shiftRequests.all(), queryKeys.cash.all(), queryKeys.budget.all(), queryKeys.dashboard.all(), queryKeys.shiftClose.all()),
    options,
  );
}

export interface CreateInspectionVariables extends IdempotentVariables {
  body: CreateInspectionRequest;
}

export function useCreateInspectionMutation(options?: CommandOptions<Inspection, CreateInspectionVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createInspection(body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.inspections.all(), queryKeys.dashboard.all(), queryKeys.notifications.all()),
    options,
  );
}

export interface CreateChecklistVariables extends IdempotentVariables {
  body: CreateChecklistRequest;
}

export function useCreateChecklistMutation(options?: CommandOptions<Checklist, CreateChecklistVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => createChecklist(body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.myDay.all()),
    options,
  );
}

export interface ConfirmAssignmentVariables extends IdempotentVariables {
  deploymentId: string;
}

export function useConfirmAssignmentMutation(options?: CommandOptions<AssignmentConfirmation, ConfirmAssignmentVariables>) {
  return useCommand(
    ({ deploymentId }, idempotencyKey) => confirmAssignment(deploymentId, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.myDay.all()),
    options,
  );
}

export interface CloseShiftVariables extends IdempotentVariables {
  shiftId: string;
  body: CloseShiftRequest;
}

export function useCloseShiftMutation(options?: CommandOptions<ShiftCloseCheck, CloseShiftVariables>) {
  return useCommand(
    ({ shiftId, body }, idempotencyKey) => closeShift(shiftId, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.shiftClose.all(), queryKeys.dashboard.all()),
    options,
  );
}

export function useAcknowledgeProblemReportMutation(options?: CommandOptions<ProblemReport, IdempotentVariables & { problemReportId: string }>) {
  return useCommand(
    ({ problemReportId }, idempotencyKey) => acknowledgeProblemReport(problemReportId, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.problemReports.all()),
    options,
  );
}

/** Site safety rules (ADD-12). */
export function useSafetyRules(options?: QueryOptions<SafetyRules>) {
  return useQuery({ ...options, queryKey: queryKeys.safetyRules.all(), queryFn: ({ signal }) => getSafetyRules({ signal }) });
}

export function useUpdateSafetyRulesMutation(options?: CommandOptions<SafetyRules, IdempotentVariables & { body: UpdateSafetyRulesRequest }>) {
  return useCommand(({ body }, idempotencyKey) => updateSafetyRules(body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.safetyRules.all()), options);
}

export function useAcknowledgeSafetyRulesMutation(
  options?: CommandOptions<SafetyRules, IdempotentVariables & { body: AcknowledgeSafetyRulesRequest }>,
) {
  return useCommand(({ body }, idempotencyKey) => acknowledgeSafetyRules(body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.safetyRules.all()), options);
}

export interface ResolveProblemReportVariables extends IdempotentVariables {
  problemReportId: string;
  body: ResolveProblemReportRequest;
}

export interface RecordProblemLossVariables extends IdempotentVariables {
  problemReportId: string;
  body: RecordProblemLossRequest;
}

/** ADD-77: the cause, owner and fix of a breakdown or stoppage. */
export function useRecordProblemLossMutation(options?: CommandOptions<ProblemReport, RecordProblemLossVariables>) {
  return useCommand(
    ({ problemReportId, body }, idempotencyKey) => recordProblemLoss(problemReportId, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.problemReports.all(), queryKeys.dashboard.all()),
    options,
  );
}

export function useResolveProblemReportMutation(options?: CommandOptions<ProblemReport, ResolveProblemReportVariables>) {
  return useCommand(
    ({ problemReportId, body }, idempotencyKey) => resolveProblemReport(problemReportId, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.problemReports.all(), queryKeys.dashboard.all(), queryKeys.shiftClose.all()),
    options,
  );
}

/* ------------------------------ people and settings (CQ-42, CQ-43) ------------------------ */

export function usePeoplePerformance(params?: PeoplePerformanceParams, options?: QueryOptions<Page<PersonPerformance>>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.people.performance(params),
    queryFn: ({ signal }) => listPeoplePerformance(params, { signal }),
  });
}

export function useSiteSettings(options?: QueryOptions<SiteSettings>) {
  return useQuery({ ...options, queryKey: queryKeys.settings.all(), queryFn: ({ signal }) => getSettings({ signal }) });
}

export interface UpdateOperatingRulesVariables extends IdempotentVariables {
  body: UpdateOperatingRulesRequest;
}

export function useUpdateOperatingRulesMutation(options?: CommandOptions<SiteSettings, UpdateOperatingRulesVariables>) {
  return useCommand(
    ({ body }, idempotencyKey) => updateOperatingRules(body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.settings.all(), queryKeys.dashboard.all()),
    options,
  );
}

export interface UpdateRolePermissionsVariables extends IdempotentVariables {
  role: Role;
  body: UpdateRolePermissionsRequest;
}

export function useUpdateRolePermissionsMutation(options?: CommandOptions<SiteSettings, UpdateRolePermissionsVariables>) {
  return useCommand(
    ({ role, body }, idempotencyKey) => updateRolePermissions(role, body, { idempotencyKey }),
    (qc) => invalidate(qc, queryKeys.settings.all(), queryKeys.me()),
    options,
  );
}
