import type { MockCleanProduction, MockWashPlantTarget } from "./wash-plant";
import type { MockCashBookEntry } from "./cash-book";
import type { MockFuelPrice } from "./fuel-pricing";
import type { MockHireEntry, MockHireMoney, MockOvertimeTerms } from "./hire";
import type { MockKitchenItem, MockKitchenMovement, MockMealPlan } from "./kitchen";
import type { MockPayAdjustment, MockPayPayment, MockPayRun } from "./payroll";
import type {
  Money,
  HireAgreement,
  SiteLocation,
  WeatherAssessment,
  PayTerms,
  ProblemLoss,
  BudgetLine,
  BudgetPlan,
  OreGrading,
  Stockpile,
  TaskPlanItem,
  TripCount,
  WashPlantRun,
  WashPlantSettings,
  Attendance,
  Camera,
  CashRequest,
  ExchangeRate,
  ChatAck,
  ChatMessage,
  Checklist,
  FuelRequest,
  Inspection,
  ProblemKind,
  ShiftRequest,
  ClockEvent,
  Correction,
  CostEntry,
  CrewTask,
  GoldSale,
  CvObservation,
  Deployment,
  DeploymentEvent,
  Equipment,
  FeatureFlag,
  FieldReportReceipt,
  FuelMovement,
  FuelReconRow,
  FuelTank,
  Geofence,
  MaterialRecord,
  Measurement,
  Notification,
  OperatingRules,
  OperatingProfile,
  Pause,
  Permission,
  PlatformHealth,
  Role,
  Shift,
  Tenant,
} from "@mine360/schemas";
import type { Clock } from "./clock";
import type { CameraScript, MockScenario } from "./scenarios";
import type { GpsSimulator } from "./gps/simulator";

export interface Section {
  id: string;
  name: string;
  supervisor_id: string;
}

/** Anyone in the seed: demo users (can sign in) and workers (appear on rosters only). */
export interface Person {
  id: string;
  name: string;
  role: Role;
  section_ids: string[];
  /** Job shown on rosters, e.g. "Excavator operator". */
  job: string;
  /** Present for the demo users only (one per role). Password "demo" — mocks only. */
  login?: { email: string; phone: string; alias: string };
  /** ADD-22: accounts created in the app (mocks keep the password in memory). */
  password?: string;
  active?: boolean;
  created_at?: string;
  /** ADD-22: deleted accounts are hidden everywhere. */
  deleted?: boolean;
}

/** Equipment with the section it is normally based in (internal to the mock). */
export interface MockEquipment extends Equipment {
  section_id: string;
}

/** Attendance as stored; clock_in and mismatch are derived when read. */
/** ADD-43: a grading as stored; `current` is worked out on read (the latest of its area and date). */
export type MockOreGrading = Omit<OreGrading, "current">;

/** ADD-44, ADD-51: a day's plan as stored; totals, gradings and the forecast are worked out on read. */
export interface MockDailyPlan {
  date: string;
  note: string | null;
  set_by_name: string;
  set_at: string;
  fuel_lines: { equipment_id: string; fuel_l: number; oil_l: number; grease_kg: number }[];
  area_lines: { work_area_id: string; planned_t: number }[];
}

/** ADD-49: a trip tap or undo as stored; `undone` is worked out on read. */
export type MockTripCount = Omit<TripCount, "undone"> & { counted_by_id: string };

/** ADD-48: a deployment's task plan. */
export interface MockTaskPlan {
  tasks: TaskPlanItem[];
  set_by_name: string;
  set_at: string;
}

export type MockBudgetLine = Omit<BudgetLine, "spent" | "remaining"> & { proposed_by_id: string };
export type MockBudgetPlan = Omit<BudgetPlan, "lines"> & { created_by_id: string; lines: MockBudgetLine[] };

export type AttendanceRow = Omit<Attendance, "employee" | "clock_in" | "clock_out" | "job" | "mismatch"> & { employee_id: string };

/** A crew task as stored; its timing is worked out from the clock on read (ADD-75). */
export type MockCrewTask = Omit<CrewTask, "timing">;

export type MockDeploymentEvent = DeploymentEvent & { deployment_id: string };

export type MockObservation = CvObservation & { deployment_id: string | null };

export interface ProblemReportRow extends FieldReportReceipt {
  kind: ProblemKind;
  equipment_id?: string;
  section_id?: string;
  status: "open" | "resolved";
  acknowledged_by_name?: string;
  acknowledged_at?: string;
  resolved_by_name?: string;
  resolved_at?: string;
  resolution_note?: string;
  /** ADD-77: the recorded cause, owner and fix (CQ-75). */
  loss?: ProblemLoss;
  description: string;
  reported_by_id: string;
  occurred_at: string;
  lat?: number;
  lon?: number;
  has_photo: boolean;
  photo?: string;
}

export interface DelayNoteRow extends FieldReportReceipt {
  deployment_id: string;
  reason: string;
  reported_by_id: string;
  occurred_at: string;
  late: boolean;
}

/** A fuel request with who made it (internal, for scope and the no-self-decision rule). */
export type FuelRequestRow = FuelRequest & { requested_by_id: string };

/** A shift request with who made it; `mine` is computed per caller when read. */
export type ShiftRequestRow = Omit<ShiftRequest, "mine"> & { requested_by_id: string };

export type ChecklistRow = Checklist & { employee_id: string };

export interface ShiftClosureRow {
  shift_id: string;
  section_id: string;
  closed_at: string;
  closed_by_name: string;
  handover_note: string;
  handover_to_name: string | null;
  /** ADD-20: the named person who accepts the handover. */
  handover_to_id?: string | null;
  accepted_at?: string | null;
  accepted_by_name?: string | null;
}

/** #40: a section's actual start and end. */
export interface ShiftHoursRow {
  shift_id: string;
  section_id: string;
  started_at: string | null;
  started_by_name: string | null;
  ended_at: string | null;
  ended_by_name: string | null;
}

/** #24: a machine or job from the crew list (operators get theirs from the release). */
export interface CrewAssignmentRow {
  shift_id: string;
  employee_id: string;
  section_id: string;
  equipment: { id: string; code: string } | null;
  task: string | null;
  assigned_by_name: string;
  assigned_at: string;
  confirmed_at: string | null;
}

export interface CrewListConfirmationRow {
  shift_id: string;
  section_id: string;
  confirmed_by_name: string;
  confirmed_at: string;
}

/** The whole in-memory database. Reset by replacing it with a fresh seed. */
export interface MockDb {
  today: string;
  tenantId: string;
  siteId: string;
  siteName: string;
  sections: Section[];
  people: Person[];
  equipment: MockEquipment[];
  profiles: OperatingProfile[];
  shifts: Shift[];
  attendance: AttendanceRow[];
  clockEvents: ClockEvent[];
  deployments: Deployment[];
  events: MockDeploymentEvent[];
  pauses: Pause[];
  measurements: Record<string, Measurement>;
  geofences: Geofence[];
  cameras: Camera[];
  observations: MockObservation[];
  fuelTanks: FuelTank[];
  fuelMovements: FuelMovement[];
  /** Earlier days' reconciliation rows (today's rows are computed from the ledger and deployments). */
  fuelReconHistory: FuelReconRow[];
  cashRequests: CashRequest[];
  /** ADD-65: who recorded each delivery (person id), so a different person confirms receipt (CQ-73). */
  deliveryRecorders: Record<string, string>;
  /** ADD-62a: ZWG per USD rates from the RBZ daily sheet (CQ-72). */
  exchangeRates: ExchangeRate[];
  /** additions.md §L (CQ-81): refused attempts to split one purchase (kept as evidence). */
  splitAttempts: { id: string; user_id: string; user_name: string; attempted_at: string; open_request_id: string; amount: Money }[];
  /** additions.md §L (CQ-82): who asked for each change after release and which executives approved it. */
  amendmentPeople: Record<string, { requested_by: string; approvers: string[] }>;
  /** Who proposed each closure, and who raised each supplier obligation (person ids, INV-21). */
  closureProposers: Record<string, string>;
  obligationRaisers: Record<string, string>;
  /** additions.md §L (CQ-83): the site cash book's own lines (opening balance and head-office transfers). */
  cashBookEntries: MockCashBookEntry[];
  /** additions.md §L (CQ-84): delivery prices, with who recorded them; fuel request approvers. */
  fuelPrices: MockFuelPrice[];
  fuelApprovers: Record<string, string[]>;
  /** additions.md §L (CQ-86): structured overtime terms per hire agreement. */
  hireOvertimeTerms: MockOvertimeTerms[];
  /** ADD-38: weekly budget plans; spent and remaining are worked out on read (budget.ts). */
  budgetPlans: MockBudgetPlan[];
  /** Phase 4 of addons-4.md: ore gradings, daily production plans, excavator task plans. */
  oreGradings: MockOreGrading[];
  dailyPlans: MockDailyPlan[];
  taskPlans: Record<string, MockTaskPlan>;
  /** Phase 5 of addons-4.md: stockpiles, the guard's trip counts (undone worked out on read), wash plant entries. */
  stockpiles: Stockpile[];
  tripCounts: MockTripCount[];
  washPlantRuns: WashPlantRun[];
  /** additions.md Phase 4 (CQ-74): plant figures, shift targets (ADD-69) and clean production (ADD-70). */
  washPlantSettings: WashPlantSettings;
  washPlantTargets: MockWashPlantTarget[];
  cleanProduction: MockCleanProduction[];
  /** additions.md Phase 6 (CQ-76): hire agreements, their daily time and the supplier's money (ADD-78). */
  hireAgreements: HireAgreement[];
  hireEntries: MockHireEntry[];
  hireMoney: MockHireMoney[];
  /** additions.md Phase 7 (CQ-77): kitchen stores and meal plans (ADD-71, ADD-72). */
  kitchenItems: MockKitchenItem[];
  kitchenMovements: MockKitchenMovement[];
  kitchenMealPlans: MockMealPlan[];
  /** additions.md Phase 8 (CQ-78): pay terms, pay runs (base pay snapshot), adjustments and payments. */
  payTerms: PayTerms[];
  payRuns: MockPayRun[];
  payAdjustments: MockPayAdjustment[];
  payPayments: MockPayPayment[];
  /** additions.md Phase 9 (CQ-79): the forecast point and the Site manager's assessments (ADD-79). */
  siteLocation: SiteLocation;
  weatherAssessments: WeatherAssessment[];
  /** Section of each cash request's requester, plus who requested (internal). */
  cashRequesters: Record<string, string>;
  materialRecords: MaterialRecord[];
  corrections: Correction[];
  /** Who requested each correction (by person id), for the self-approval rule (INV-21). */
  correctionRequesters: Record<string, string>;
  notifications: Notification[];
  problemReports: ProblemReportRow[];
  delayNotes: DelayNoteRow[];
  // Role scope v2 (CONTRACT-PROPOSAL, CQ-32…37).
  fuelRequests: FuelRequestRow[];
  shiftRequests: ShiftRequestRow[];
  inspections: Inspection[];
  checklists: ChecklistRow[];
  /** deployment id → confirmation by its operator. */
  assignmentConfirmations: Record<string, { confirmed_at: string; confirmed_by_name: string }>;
  shiftClosures: ShiftClosureRow[];
  /** #40, #24, #41 (addons.md Phase 2). */
  shiftHours: ShiftHoursRow[];
  crewAssignments: CrewAssignmentRow[];
  crewListConfirmations: CrewListConfirmationRow[];
  /** ADD-75: `timing` is worked out on read (crew.ts taskView). */
  crewTasks: MockCrewTask[];
  /** ADD-29, ADD-30. */
  costEntries: CostEntry[];
  goldSales: GoldSale[];
  /** ADD-12: the site's safety rules and who confirmed which version. */
  safetyRules: { version: number; rules: string[]; updated_by_name: string | null; updated_at: string | null };
  safetyAcks: { user_id: string; version: number; acknowledged_at: string }[];
  /** ADD-33: the site chat. */
  chatMessages: (ChatMessage & { acks: ChatAck[] })[];
  /** Operating rules and role permissions (CONTRACT-PROPOSAL CQ-43); the server enforces them. */
  settings: {
    operating_rules: OperatingRules;
    role_permissions: Record<Role, Permission[]>;
    version: number;
    updated_by_name: string | null;
    updated_at: string | null;
  };
  platform: Omit<PlatformHealth, "ws_connections">;
  /** Tenants on the platform (Riverbed plus a trial tenant), for the Admin app. */
  tenants: Tenant[];
  /** Users of tenants other than Riverbed (Riverbed's users are `people`). */
  otherTenantUsers: { id: string; name: string; role: Role; tenant_id: string; last_sign_in_at: string | null }[];
  /** Last sign-in per Riverbed person id (demo users only). */
  lastSignIn: Record<string, string>;
  featureFlags: FeatureFlag[];
  /** Which scenario this database was seeded from (default "riverbed"). */
  scenario?: MockScenario;
  /** Scripted simulated cameras ("fresh-day" scenario only). */
  cameraScript?: CameraScript;
  nextId: number;
}

export interface MockContext {
  /** The current database (replaced on reset, so always read through this getter). */
  db: () => MockDb;
  clock: Clock;
  /** Creates a new id with a readable prefix, e.g. "dep_1a". */
  newId: (prefix: string) => string;
  /** GPS route simulator for the live map, when enabled. */
  gps: GpsSimulator | null;
}

export interface AuthedUser {
  person: Person;
  permissions: readonly Permission[];
}
