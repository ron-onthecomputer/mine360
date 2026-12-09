import * as S from "@mine360/schemas";
import { z } from "zod";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * One REST endpoint the frontend calls, with the schemas it sends and expects. Used by
 * `pnpm contract:check` to compare the frontend with the backend's /openapi.json. Paths are
 * relative to /api/v1; `{…}` marks a path segment.
 */
export interface EndpointSpec {
  method: HttpMethod;
  path: string;
  /** Query parameters (list filters, periods, paging). */
  query?: z.ZodType;
  /** JSON body (or multipart fields when `multipart`). */
  request?: z.ZodType;
  /** 2xx response body; omitted when the body is ignored (204, CSV download). */
  response?: z.ZodType;
  multipart?: boolean;
  /** Non-JSON response, e.g. "text/csv". */
  responseType?: string;
}

const get = (path: string, response: z.ZodType, query?: z.ZodType): EndpointSpec => ({ method: "GET", path, response, ...(query ? { query } : {}) });
const post = (path: string, request: z.ZodType | undefined, response: z.ZodType | undefined): EndpointSpec => ({
  method: "POST",
  path,
  ...(request ? { request } : {}),
  ...(response ? { response } : {}),
});

/**
 * Every endpoint in src/endpoints and src/http.ts. A test (endpoint-list.test.ts) fails when a
 * call() in those files is missing here.
 */
export const API_ENDPOINTS: readonly EndpointSpec[] = [
  // auth
  post("/auth/login", S.LoginRequest, S.LoginResponse),
  post("/auth/refresh", undefined, S.RefreshResponse),
  post("/auth/logout", undefined, undefined),
  get("/me", S.Me),
  // equipment
  get("/equipment", S.Paginated(S.Equipment), S.EquipmentListParams),
  post("/equipment", S.CreateEquipmentRequest, S.Equipment),
  get("/equipment/{id}", S.Equipment),
  get("/equipment/{id}/operating-profiles", S.Paginated(S.OperatingProfile), S.PageParams),
  post("/equipment/{id}/operating-profiles", S.CreateOperatingProfileRequest, S.OperatingProfile),
  get("/equipment/{id}/track", S.Track, S.TrackParams),
  { method: "GET", path: "/reports/equipment", query: S.EquipmentReportParams, responseType: "text/csv" },
  // shifts, sections, attendance, clock
  get("/shifts", S.Paginated(S.Shift), S.ShiftListParams),
  post("/shifts", S.CreateShiftRequest, S.Shift),
  get("/shifts/{id}", S.Shift),
  { method: "PUT", path: "/shifts/{id}/targets", request: S.SetShiftTargetsRequest, response: S.Shift },
  get("/shifts/{id}/on-duty", z.array(S.OnDutyRow)),
  get("/sections", S.Paginated(S.Section), S.PageParams),
  get("/shifts/{id}/attendance", S.Paginated(S.Attendance), S.PageParams),
  { method: "PUT", path: "/shifts/{id}/attendance/{employee_id}", request: S.UpdateAttendanceRequest, response: S.Attendance },
  post("/clock-events", S.CreateClockEventRequest, S.ClockEvent),
  post("/clock-events/batch", S.CreateClockEventBatchRequest, S.ClockEventBatch),
  get("/clock-events", S.Paginated(S.ClockEvent), S.ClockEventListParams),
  // deployments
  get("/deployments", S.Paginated(S.Deployment), S.DeploymentListParams),
  get("/deployments/{id}", S.Deployment),
  post("/deployments", S.ReleaseDeploymentRequest, S.Deployment),
  post("/deployments/{id}/cancel", S.CancelDeploymentRequest, S.Deployment),
  post("/deployments/{id}/depart", S.DepartDeploymentRequest, S.Deployment),
  post("/deployments/{id}/start", S.StartWorkRequest, S.Deployment),
  post("/deployments/{id}/pauses", S.StartPauseRequest, S.Pause),
  post("/deployments/{id}/pauses/{pid}/end", S.EndPauseRequest, S.Pause),
  post("/deployments/{id}/fuel-added", S.FuelAddedRequest, S.Deployment),
  post("/deployments/{id}/finish", S.FinishDeploymentRequest, S.Deployment),
  post("/deployments/{id}/measurement", S.RecordMeasurementRequest, S.Deployment),
  post("/deployments/{id}/return", S.ReturnDeploymentRequest, S.Deployment),
  get("/deployments/{id}/timeline", z.array(S.DeploymentEvent)),
  get("/deployments/{id}/estimates", S.DeploymentEstimates),
  // site, cameras
  get("/geofences", S.Paginated(S.Geofence), S.PageParams),
  get("/cameras", S.Paginated(S.Camera), S.PageParams),
  get("/cv/observations", S.Paginated(S.CvObservation), S.CvObservationListParams),
  post("/cv/observations/{id}/review", S.ReviewObservationRequest, S.CvObservation),
  // fuel
  get("/fuel/tanks", S.Paginated(S.FuelTank), S.PageParams),
  get("/fuel/movements", S.Paginated(S.FuelMovement), S.FuelMovementListParams),
  post("/fuel/movements", S.CreateFuelMovementRequest, S.FuelMovement),
  post("/fuel/counts", S.CreateFuelCountRequest, S.FuelTank),
  get("/fuel/reconciliation", S.Paginated(S.FuelReconRow), S.FuelReconciliationParams),
  // production plan (Phase 4, CQ-68)
  get("/ore-gradings", S.Paginated(S.OreGrading), S.OreGradingListParams),
  post("/ore-gradings", S.CreateOreGradingRequest, S.OreGrading),
  get("/production-plans", S.ProductionPlanPeriod, S.ProductionPlanParams),
  { method: "PUT", path: "/production-plans/{date}", request: S.SetDailyPlanRequest, response: S.DailyPlan },
  get("/deployments/{id}/task-plan", S.DeploymentTaskPlan),
  { method: "PUT", path: "/deployments/{id}/task-plan", request: S.SetTaskPlanRequest, response: S.DeploymentTaskPlan },
  // stockpiles, the gate and the wash plant (Phase 5, CQ-69)
  get("/stockpiles", S.Paginated(S.Stockpile), S.PageParams),
  post("/stockpiles", S.CreateStockpileRequest, S.Stockpile),
  post("/stockpiles/{id}/archive", undefined, S.Stockpile),
  get("/stockpiles/summary", S.StockpileSummary, S.StockpileSummaryParams),
  get("/trip-counts", S.Paginated(S.TripCount), S.TripCountListParams),
  post("/trip-counts", S.CreateTripCountRequest, S.TripCount),
  get("/wash-plant-runs", S.Paginated(S.WashPlantRun), S.WashPlantRunListParams),
  post("/wash-plant-runs", S.CreateWashPlantRunRequest, S.WashPlantRun),
  post("/equipment/{id}/carry-capacity", S.SetCarryCapacityRequest, S.Equipment),
  // weekly budget (ADD-38, CQ-67)
  get("/budget-plans", S.Paginated(S.BudgetPlan), S.BudgetPlanListParams),
  post("/budget-plans", S.CreateBudgetPlanRequest, S.BudgetPlan),
  post("/budget-plans/{id}/lines", S.AddBudgetLineRequest, S.BudgetPlan),
  post("/budget-plans/{id}/lines/{line_id}/decision", S.BudgetLineDecisionRequest, S.BudgetPlan),
  // cash
  get("/cash-requests", S.Paginated(S.CashRequest), S.CashRequestListParams),
  post("/cash-requests", S.CreateCashRequestRequest, S.CashRequest),
  ...S.CASH_ACTIONS.map((action) => post(`/cash-requests/{id}/${action}`, S.CashActionRequest, S.CashRequest)),
  { method: "POST", path: "/cash-requests/{id}/receipts", request: S.UploadReceiptRequest, response: S.Receipt, multipart: true },
  ...(["verify", "reject"] as const satisfies readonly S.ReceiptAction[]).map((action) =>
    post(`/receipts/{id}/${action}`, S.ReceiptDecisionRequest, S.Receipt),
  ),
  // production and reports
  get("/material-records", S.Paginated(S.MaterialRecord), S.MaterialRecordListParams),
  post("/material-records", S.CreateMaterialRecordRequest, S.MaterialRecord),
  get("/production/funnel", S.ProductionFunnel, S.ProductionPeriodParams),
  get("/reports/cost-per-tonne", S.CostPerTonne, S.ProductionPeriodParams),
  // corrections, field reports, notifications, overview
  get("/corrections", S.Paginated(S.Correction), S.CorrectionListParams),
  post("/corrections", S.CreateCorrectionRequest, S.Correction),
  post("/corrections/{id}/decision", S.CorrectionDecisionRequest, S.Correction),
  post("/problem-reports", S.CreateProblemReportRequest, S.FieldReportReceipt),
  post("/delay-notes", S.CreateDelayNoteRequest, S.FieldReportReceipt),
  get("/notifications", S.Paginated(S.Notification), S.NotificationListParams),
  post("/notifications/{id}/ack", undefined, S.Notification),
  get("/overview", S.OverviewSummary, S.OverviewParams),
  // role scope v2 (CONTRACT-PROPOSAL, CQ-31…38)
  get("/dashboard", S.DashboardSummary, S.DashboardParams),
  get("/fuel-requests", S.Paginated(S.FuelRequest), S.FuelRequestListParams),
  post("/fuel-requests", S.CreateFuelRequestRequest, S.FuelRequest),
  post("/fuel-requests/{id}/approve", S.FuelRequestDecisionRequest, S.FuelRequest),
  post("/fuel-requests/{id}/reject", S.FuelRequestDecisionRequest, S.FuelRequest),
  post("/fuel-requests/{id}/received", S.FuelReceivedRequest, S.FuelRequest),
  get("/shift-requests", S.Paginated(S.ShiftRequest), S.ShiftRequestListParams),
  post("/shift-requests", S.CreateShiftRequestRequest, S.ShiftRequest),
  post("/shift-requests/{id}/escalate", S.EscalateShiftRequestRequest, S.ShiftRequest),
  post("/shift-requests/{id}/decision", S.ShiftRequestDecisionRequest, S.ShiftRequest),
  get("/inspections", S.Paginated(S.Inspection), S.InspectionListParams),
  post("/inspections", S.CreateInspectionRequest, S.Inspection),
  get("/me/today", S.MyDay),
  post("/checklists", S.CreateChecklistRequest, S.Checklist),
  post("/deployments/{id}/assignment-confirmation", undefined, S.AssignmentConfirmation),
  get("/delay-notes", S.Paginated(S.DelayNote), S.DelayNoteListParams),
  get("/problem-reports", S.Paginated(S.ProblemReport), S.ProblemReportListParams),
  post("/problem-reports/{id}/acknowledge", undefined, S.ProblemReport),
  post("/problem-reports/{id}/resolve", S.ResolveProblemReportRequest, S.ProblemReport),
  get("/shifts/{id}/close-check", S.ShiftCloseCheck, S.ShiftCloseParams),
  post("/shifts/{id}/close", S.CloseShiftRequest, S.ShiftCloseCheck),
  // #40 shift hours, ADD-20 handover (CQ-55)
  post("/shifts/{id}/start", S.StartShiftRequest, S.Shift),
  post("/shifts/{id}/handover/accept", S.AcceptHandoverRequest, S.ShiftCloseCheck),
  get("/shift-closures", S.Paginated(S.ShiftClosure), S.ShiftClosureParams),
  // #24 crew list (CQ-56), #41 crew tasks (CQ-57), ADD-18 checklists (CQ-58)
  get("/shifts/{id}/crew", S.CrewList, S.SectionParams),
  { method: "PUT", path: "/shifts/{id}/crew/{employee_id}", request: S.AssignCrewRequest, response: S.CrewList },
  post("/shifts/{id}/crew/confirm", S.ConfirmCrewListRequest, S.CrewList),
  post("/shifts/{id}/crew/me/confirm", undefined, S.CrewAssignment),
  get("/shifts/{id}/tasks", z.array(S.CrewTask), S.CrewTaskParams),
  post("/shifts/{id}/tasks", S.CreateCrewTaskRequest, S.CrewTask),
  post("/tasks/{id}/done", undefined, S.CrewTask),
  get("/shifts/{id}/checklists", z.array(S.ChecklistRow), S.SectionParams),
  // Phase 3–4 (CQ-60…64)
  get("/fuel/machines", z.array(S.FuelMachineRow), S.FuelMachineParams),
  get("/costs", z.array(S.CostEntry), S.DatePeriodParams),
  post("/costs", S.CreateCostEntryRequest, S.CostEntry),
  get("/gold-sales", z.array(S.GoldSale), S.DatePeriodParams),
  post("/gold-sales", S.CreateGoldSaleRequest, S.GoldSale),
  get("/reports/pnl", S.ProfitAndLoss, S.PnlParams),
  get("/reports/summary", S.ReportSummary, S.DatePeriodParams),
  // the Executive portal (Phase 6, CQ-70)
  get("/executive/summary", S.ExecutiveSummary, S.ExecutivePeriodParams),
  get("/executive/machines", S.MachineDay, S.MachineDayParams),
  get("/executive/trend", S.ExecutiveTrend, S.ExecutivePeriodParams),
  get("/people/performance", S.Paginated(S.PersonPerformance), S.PeoplePerformanceParams),
  get("/settings", S.SiteSettings),
  get("/safety-rules", S.SafetyRules),
  { method: "PUT", path: "/safety-rules", request: S.UpdateSafetyRulesRequest, response: S.SafetyRules },
  post("/safety-rules/acknowledge", S.AcknowledgeSafetyRulesRequest, S.SafetyRules),
  { method: "PUT", path: "/settings/operating-rules", request: S.UpdateOperatingRulesRequest, response: S.SiteSettings },
  { method: "PUT", path: "/settings/roles/{role}", request: S.UpdateRolePermissionsRequest, response: S.SiteSettings },
  // accounts and chat (CONTRACT-PROPOSAL, CQ-50)
  get("/users", S.Paginated(S.UserAccount), S.UserListParams),
  post("/users", S.CreateUserRequest, S.UserAccount),
  { method: "PATCH", path: "/users/{id}", request: S.UpdateUserRequest, response: S.UserAccount },
  { method: "DELETE", path: "/users/{id}" },
  post("/users/{id}/deactivate", undefined, S.UserAccount),
  post("/users/{id}/activate", undefined, S.UserAccount),
  post("/users/{id}/password", S.SetPasswordRequest, S.UserAccount),
  get("/chat/messages", S.Paginated(S.ChatMessage), S.PageParams),
  post("/chat/messages", S.SendChatMessageRequest, S.ChatMessage),
  post("/chat/messages/{id}/ack", undefined, S.ChatMessage),
  get("/chat/messages/{id}/acks", z.array(S.ChatAck)),
  // platform (admin)
  get("/platform/health", S.PlatformHealth),
  get("/platform/tenants", S.Paginated(S.Tenant), S.PageParams),
  get("/platform/users", S.Paginated(S.PlatformUser), S.PlatformUserListParams),
  get("/platform/audit", S.Paginated(S.AuditEntry), S.AuditListParams),
  get("/platform/feature-flags", S.Paginated(S.FeatureFlag), S.PageParams),
];
