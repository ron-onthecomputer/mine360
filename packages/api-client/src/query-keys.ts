import type {
  AuditListParams,
  CashBookParams,
  SupplierObligationListParams,
  ExecutivePeriodParams,
  MachineDayParams,
  BudgetPlanListParams,
  OreGradingListParams,
  StockpileSummaryParams,
  TripCountListParams,
  WashPlantRunListParams,
  WashPlantDayParams,
  WashPlantLimitsParams,
  CleanProductionListParams,
  HireAgreementListParams,
  KitchenDayParams,
  KitchenMovementListParams,
  PayTermsListParams,
  WeatherAssessmentParams,
  ProductionPlanParams,
  CashRequestListParams,
  ClockEventListParams,
  CorrectionListParams,
  CvObservationListParams,
  DashboardParams,
  DelayNoteListParams,
  PeoplePerformanceParams,
  FuelRequestListParams,
  InspectionListParams,
  ProblemReportListParams,
  ShiftCloseParams,
  ShiftClosureParams,
  DatePeriodParams,
  FuelMachineParams,
  PnlParams,
  ShiftRequestListParams,
  DeploymentListParams,
  EquipmentListParams,
  FuelMovementListParams,
  FuelReconciliationParams,
  MaterialRecordListParams,
  NotificationListParams,
  OverviewParams,
  PageParams,
  PlatformUserListParams,
  ProductionPeriodParams,
  ShiftListParams,
  TrackParams,
  UserListParams,
} from "@mine360/schemas";

/**
 * The single query key factory. Keys are hierarchical so mutations can invalidate precisely:
 * `deployments.lists()` matches every deployment list, `deployments.detail(id)` matches that
 * deployment together with its timeline and estimates, and nothing else.
 */
const p = <T extends object>(params: T | undefined) => params ?? {};

const EQUIPMENT = "equipment";
const SHIFTS = "shifts";
const ATTENDANCE = "attendance";
const CLOCK_EVENTS = "clock-events";
const DEPLOYMENTS = "deployments";
const GEOFENCES = "geofences";
const CAMERAS = "cameras";
const CV_OBSERVATIONS = "cv-observations";
const FUEL = "fuel";
const CASH = "cash-requests";
const PRODUCTION = "production";
const CORRECTIONS = "corrections";
const NOTIFICATIONS = "notifications";
const OVERVIEW = "overview";

export const queryKeys = {
  me: () => ["me"] as const,

  equipment: {
    all: () => [EQUIPMENT] as const,
    lists: () => [EQUIPMENT, "list"] as const,
    list: (params?: EquipmentListParams) => [EQUIPMENT, "list", p(params)] as const,
    detail: (equipmentId: string) => [EQUIPMENT, "detail", equipmentId] as const,
    operatingProfiles: (equipmentId: string, params?: PageParams) =>
      [EQUIPMENT, "detail", equipmentId, "operating-profiles", p(params)] as const,
    track: (equipmentId: string, params: TrackParams) => [EQUIPMENT, "detail", equipmentId, "track", params] as const,
  },

  sections: {
    all: () => ["sections"] as const,
    list: (params?: PageParams) => ["sections", p(params)] as const,
  },

  shifts: {
    all: () => [SHIFTS] as const,
    lists: () => [SHIFTS, "list"] as const,
    list: (params?: ShiftListParams) => [SHIFTS, "list", p(params)] as const,
    detail: (shiftId: string) => [SHIFTS, "detail", shiftId] as const,
  },

  attendance: {
    all: () => [ATTENDANCE] as const,
    shift: (shiftId: string) => [ATTENDANCE, shiftId] as const,
    list: (shiftId: string, params?: PageParams) => [ATTENDANCE, shiftId, p(params)] as const,
  },

  clockEvents: {
    all: () => [CLOCK_EVENTS] as const,
    list: (params?: ClockEventListParams) => [CLOCK_EVENTS, p(params)] as const,
  },

  deployments: {
    all: () => [DEPLOYMENTS] as const,
    lists: () => [DEPLOYMENTS, "list"] as const,
    list: (params?: DeploymentListParams) => [DEPLOYMENTS, "list", p(params)] as const,
    details: () => [DEPLOYMENTS, "detail"] as const,
    detail: (deploymentId: string) => [DEPLOYMENTS, "detail", deploymentId] as const,
    timeline: (deploymentId: string) => [DEPLOYMENTS, "detail", deploymentId, "timeline"] as const,
    estimates: (deploymentId: string) => [DEPLOYMENTS, "detail", deploymentId, "estimates"] as const,
    operators: (deploymentId: string) => [DEPLOYMENTS, "detail", deploymentId, "operators"] as const,
  },

  geofences: {
    all: () => [GEOFENCES] as const,
    list: (params?: PageParams) => [GEOFENCES, p(params)] as const,
  },

  cameras: {
    all: () => [CAMERAS] as const,
    list: (params?: PageParams) => [CAMERAS, p(params)] as const,
  },

  cvObservations: {
    all: () => [CV_OBSERVATIONS] as const,
    list: (params?: CvObservationListParams) => [CV_OBSERVATIONS, p(params)] as const,
    /** Paged (infinite) lists; still under all() so review invalidation refreshes them. */
    pages: (params?: Omit<CvObservationListParams, "cursor">) => [CV_OBSERVATIONS, "pages", p(params)] as const,
  },

  fuel: {
    all: () => [FUEL] as const,
    tankLists: () => [FUEL, "tanks"] as const,
    tanks: (params?: PageParams) => [FUEL, "tanks", p(params)] as const,
    movementLists: () => [FUEL, "movements"] as const,
    movements: (params?: FuelMovementListParams) => [FUEL, "movements", p(params)] as const,
    reconciliations: () => [FUEL, "reconciliation"] as const,
    reconciliation: (params?: FuelReconciliationParams) => [FUEL, "reconciliation", p(params)] as const,
    machines: (params?: FuelMachineParams) => [FUEL, "machines", p(params)] as const,
    // additions.md §L (CQ-84)
    stockValue: () => [FUEL, "stock-value"] as const,
  },

  /** ADD-29…31: costs, gold sales, profit and loss, period reports. */
  finance: {
    all: () => ["finance"] as const,
    costs: (params: DatePeriodParams) => ["finance", "costs", p(params)] as const,
    sales: (params: DatePeriodParams) => ["finance", "sales", p(params)] as const,
    pnl: (params: PnlParams) => ["finance", "pnl", p(params)] as const,
    summary: (params: DatePeriodParams) => ["finance", "summary", p(params)] as const,
  },

  // Phase 4 (CONTRACT-PROPOSAL, CQ-68): ore gradings, daily production plans, task plans.
  oreGradings: {
    all: () => ["ore-gradings"] as const,
    list: (params?: OreGradingListParams) => ["ore-gradings", p(params)] as const,
  },
  productionPlans: {
    all: () => ["production-plans"] as const,
    period: (params: ProductionPlanParams) => ["production-plans", p(params)] as const,
  },
  taskPlans: {
    all: () => ["task-plans"] as const,
    detail: (deploymentId: string) => ["task-plans", deploymentId] as const,
  },

  // Phase 6 (CONTRACT-PROPOSAL, CQ-70): the Executive portal.
  executive: {
    all: () => ["executive"] as const,
    summary: (params: ExecutivePeriodParams) => ["executive", "summary", p(params)] as const,
    machines: (params: MachineDayParams) => ["executive", "machines", p(params)] as const,
    trend: (params: ExecutivePeriodParams) => ["executive", "trend", p(params)] as const,
  },
  // Phase 5 (CONTRACT-PROPOSAL, CQ-69): stockpiles, trip counts, wash plant runs.
  stockpiles: {
    all: () => ["stockpiles"] as const,
    list: (params?: PageParams) => ["stockpiles", "list", p(params)] as const,
    summary: (params: StockpileSummaryParams) => ["stockpiles", "summary", p(params)] as const,
  },
  tripCounts: {
    all: () => ["trip-counts"] as const,
    list: (params?: TripCountListParams) => ["trip-counts", p(params)] as const,
  },
  washPlantRuns: {
    all: () => ["wash-plant-runs"] as const,
    list: (params?: WashPlantRunListParams) => ["wash-plant-runs", p(params)] as const,
  },
  // CQ-74: wash plant targets and clean production (additions.md Phase 4).
  washPlant: {
    all: () => ["wash-plant"] as const,
    settings: () => ["wash-plant", "settings"] as const,
    limits: (params: WashPlantLimitsParams) => ["wash-plant", "limits", p(params)] as const,
    day: (params: WashPlantDayParams) => ["wash-plant", "day", p(params)] as const,
  },
  // CQ-76: hire agreements (additions.md Phase 6).
  hire: {
    all: () => ["hire-agreements"] as const,
    list: (params?: HireAgreementListParams) => ["hire-agreements", "list", p(params)] as const,
    detail: (id: string) => ["hire-agreements", "detail", id] as const,
  },
  // CQ-77: the kitchen (additions.md Phase 7).
  kitchen: {
    all: () => ["kitchen"] as const,
    items: (params?: PageParams) => ["kitchen", "items", p(params)] as const,
    movements: (params?: KitchenMovementListParams) => ["kitchen", "movements", p(params)] as const,
    day: (params: KitchenDayParams) => ["kitchen", "day", p(params)] as const,
  },
  // CQ-78: pay terms, pay runs and My pay (additions.md Phase 8).
  pay: {
    all: () => ["pay"] as const,
    terms: (params?: PayTermsListParams) => ["pay", "terms", p(params)] as const,
    runs: (params?: PageParams) => ["pay", "runs", p(params)] as const,
    run: (id: string) => ["pay", "run", id] as const,
    mine: () => ["pay", "mine"] as const,
  },
  // CQ-79: weather (additions.md Phase 9).
  weather: {
    all: () => ["weather"] as const,
    location: () => ["weather", "location"] as const,
    forecast: () => ["weather", "forecast"] as const,
    assessments: (params: WeatherAssessmentParams) => ["weather", "assessments", p(params)] as const,
  },
  cleanProduction: {
    all: () => ["clean-production"] as const,
    list: (params?: CleanProductionListParams) => ["clean-production", "list", p(params)] as const,
    detail: (id: string) => ["clean-production", "detail", id] as const,
  },

  // ADD-38: weekly budget plans (CONTRACT-PROPOSAL, CQ-67).
  budget: {
    all: () => ["budget-plans"] as const,
    list: (params?: BudgetPlanListParams) => ["budget-plans", "list", p(params)] as const,
  },

  cash: {
    all: () => [CASH] as const,
    lists: () => [CASH, "list"] as const,
    list: (params?: CashRequestListParams) => [CASH, "list", p(params)] as const,
    rates: (params?: PageParams) => [CASH, "exchange-rates", p(params)] as const,
    // additions.md §L (CQ-82, CQ-83)
    obligations: (params?: SupplierObligationListParams) => [CASH, "supplier-obligations", p(params)] as const,
    book: (params: CashBookParams) => [CASH, "cash-book", params] as const,
  },

  production: {
    all: () => [PRODUCTION] as const,
    recordLists: () => [PRODUCTION, "material-records"] as const,
    records: (params?: MaterialRecordListParams) => [PRODUCTION, "material-records", p(params)] as const,
    funnels: () => [PRODUCTION, "funnel"] as const,
    funnel: (params: ProductionPeriodParams) => [PRODUCTION, "funnel", params] as const,
    costPerTonnes: () => [PRODUCTION, "cost-per-tonne"] as const,
    costPerTonne: (params: ProductionPeriodParams) => [PRODUCTION, "cost-per-tonne", params] as const,
  },

  corrections: {
    all: () => [CORRECTIONS] as const,
    list: (params?: CorrectionListParams) => [CORRECTIONS, p(params)] as const,
  },

  notifications: {
    all: () => [NOTIFICATIONS] as const,
    list: (params?: NotificationListParams) => [NOTIFICATIONS, p(params)] as const,
  },

  overview: {
    all: () => [OVERVIEW] as const,
    summary: (params?: OverviewParams) => [OVERVIEW, p(params)] as const,
  },

  // Role scope v2 (CONTRACT-PROPOSAL, CQ-31…38).
  dashboard: {
    all: () => ["dashboard"] as const,
    summary: (params?: DashboardParams) => ["dashboard", p(params)] as const,
  },

  fuelRequests: {
    all: () => ["fuel-requests"] as const,
    list: (params?: FuelRequestListParams) => ["fuel-requests", p(params)] as const,
  },

  shiftRequests: {
    all: () => ["shift-requests"] as const,
    list: (params?: ShiftRequestListParams) => ["shift-requests", p(params)] as const,
  },

  inspections: {
    all: () => ["inspections"] as const,
    list: (params?: InspectionListParams) => ["inspections", p(params)] as const,
  },

  delayNotes: {
    all: () => ["delay-notes"] as const,
    list: (params?: DelayNoteListParams) => ["delay-notes", p(params)] as const,
  },

  users: {
    all: () => ["users"] as const,
    list: (params?: UserListParams) => ["users", p(params)] as const,
  },

  chat: {
    all: () => ["chat"] as const,
    list: (params?: PageParams) => ["chat", "list", p(params)] as const,
    acks: (messageId: string) => ["chat", "acks", messageId] as const,
  },

  safetyRules: {
    all: () => ["safety-rules"] as const,
  },

  problemReports: {
    all: () => ["problem-reports"] as const,
    list: (params?: ProblemReportListParams) => ["problem-reports", p(params)] as const,
  },

  myDay: {
    all: () => ["me", "today"] as const,
  },

  people: {
    all: () => ["people"] as const,
    performance: (params?: PeoplePerformanceParams) => ["people", "performance", p(params)] as const,
  },

  settings: {
    all: () => ["settings"] as const,
  },

  shiftClose: {
    all: () => ["shift-close"] as const,
    check: (shiftId: string, params: ShiftCloseParams) => ["shift-close", shiftId, params] as const,
    closures: (params?: ShiftClosureParams) => ["shift-close", "closures", p(params)] as const,
  },

  /** #24 crew list, #41 crew tasks, ADD-18 checklists. */
  crew: {
    all: () => ["crew"] as const,
    list: (shiftId: string, sectionId: string) => ["crew", "list", shiftId, sectionId] as const,
    tasks: (shiftId: string, sectionId: string) => ["crew", "tasks", shiftId, sectionId] as const,
    checklists: (shiftId: string, sectionId: string) => ["crew", "checklists", shiftId, sectionId] as const,
  },

  platform: {
    all: () => ["platform"] as const,
    health: () => ["platform", "health"] as const,
    tenants: (params?: PageParams) => ["platform", "tenants", p(params)] as const,
    users: (params?: PlatformUserListParams) => ["platform", "users", p(params)] as const,
    audit: (params?: AuditListParams) => ["platform", "audit", p(params)] as const,
    flags: (params?: PageParams) => ["platform", "feature-flags", p(params)] as const,
  },
} as const;
