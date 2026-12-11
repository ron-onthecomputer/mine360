// Display labels for the role scope v2 records (docs/role-scope.md). Pure text, no calculations.
import type { BudgetCategory, BudgetLineState, DashboardMachineState, EquipmentCategory, ExcavatorTaskKind, OreGradeLabel, FuelRequestState, Permission, ProblemKind, Role, ShiftRequestKind, ShiftRequestState } from "@mine360/schemas";

export const SHIFT_REQUEST_KIND_LABELS: Record<ShiftRequestKind, string> = {
  food: "Food or water",
  ppe: "PPE",
  tools: "Tools",
  equipment: "Equipment",
  assistance: "Assistance",
  other: "Other",
};

export const SHIFT_REQUEST_STATE_LABELS: Record<ShiftRequestState, string> = {
  open: "Waiting for the Site manager",
  escalated: "With management",
  approved: "Approved",
  rejected: "Rejected",
  fulfilled: "Delivered",
};

export const FUEL_REQUEST_STATE_LABELS: Record<FuelRequestState, string> = {
  requested: "Waiting for a manager's approval",
  approved: "Approved — waiting for fuel",
  rejected: "Rejected",
  received: "Received",
};

export const PROBLEM_KIND_LABELS: Record<ProblemKind, string> = {
  problem: "Problem",
  breakdown: "Breakdown",
  unsafe_condition: "Unsafe condition",
  safety_stop: "Safety stop",
};

export const MACHINE_STATE_LABELS: Record<DashboardMachineState, string> = {
  working: "Working",
  idle: "Idle",
  travelling: "Travelling",
  delayed: "Delayed",
  broken: "Broken down",
  off: "Off / at base",
  stale: "No signal",
};

/** Plain-language names for permissions, shown in Settings → Permissions. */
export const PERMISSION_LABELS: Record<Permission, string> = {
  "overview.view": "See the Overview dashboard",
  "map.view": "See the live map",
  "shift.view": "See shifts",
  "shift.plan": "Plan shifts",
  "shift.target": "Set shift targets",
  "equipment.view": "See equipment",
  "equipment.register.edit": "Edit the equipment register",
  "equipment.operating_profile.edit": "Record machine operating figures",
  "deployment.view": "See deployments",
  "deployment.release": "Release machines",
  "deployment.actions": "Record departure, work, pauses, finish and return",
  "attendance.view": "See attendance",
  "attendance.mark": "Mark attendance",
  "clock.self": "Clock in and out",
  "camera.view": "See cameras",
  "camera.review": "Review camera observations",
  "fuel.view": "See fuel",
  "fuel.issue": "Record fuel deliveries and issues",
  "fuel.count": "Record tank dip counts",
  "fuel.request": "Request fuel and confirm receipt",
  "fuel.request.decide": "Approve or reject fuel requests",
  "cash.view": "See cash requests",
  "cash.request": "Request cash",
  "cash.approve": "Approve or reject cash requests over budget",
  "cash.release": "Release cash",
  "budget.plan": "Plan the weekly budget",
  "budget.approve": "Approve or reject budget lines",
  "receipt.upload": "Upload receipts",
  "receipt.verify": "Verify receipts",
  "production.view": "See production",
  "production.record": "Record production",
  "correction.request": "Request corrections",
  "correction.decide": "Decide corrections",
  "field_report.create": "Report problems and delays",
  "request.create": "Request food, PPE, tools or help",
  "request.escalate": "Escalate or turn down crew requests",
  "request.decide": "Decide crew requests",
  "inspection.record": "Record pre-start inspections",
  "checklist.self": "Complete own safety checklists",
  "shift.close": "Close a section's shift",
  "problem.resolve": "Resolve problem reports",
  "people.view": "See people and performance",
  "report.view": "See reports",
  "report.export": "Export reports (CSV)",
  "settings.manage": "Manage settings and permissions",
  "user.manage": "Manage every account",
  "user.manage.crew": "Manage employee accounts of own sections",
  "chat.use": "Use the site chat",
  "equipment.add": "Register new machines",
  "task.assign": "Give crew tasks for the shift",
  "cost.record": "Record daily project costs",
  "income.record": "Record gold sold",
  "platform.health": "Platform health (Mine360 team)",
  "platform.devices": "Platform devices (Mine360 team)",
  "platform.tenants": "Platform tenants (Mine360 team)",
  "platform.audit": "Platform audit (Mine360 team)",
  "platform.flags": "Platform feature flags (Mine360 team)",
  "trip.count": "Count tipper trips per stockpile",
  "executive.view": "Executive portal: day, week and month summaries",
  "delivery.record": "Record goods delivered on site",
  "delivery.receive": "Confirm goods received (not your own delivery record)",
  "kitchen.manage": "Plan meals and keep the kitchen stores",
  "pay.manage": "Keep pay terms, prepare pay runs and record pay",
  "pay.approve": "Approve pay runs (not one you prepared)",
  "pay.pay": "Pay salaries from site cash",
  "kitchen.stores": "Receive and issue kitchen store stock",
  "kitchen.cook": "Confirm kitchen receipts and record meals (cook)",
};

export const ROLE_LABELS: Record<Role, string> = {
  boss: "Owner / Boss",
  site_manager: "Site manager",
  employee: "Employee (operators, drivers, workers)",
  storekeeper: "Fuel Controller",
  cashier: "Cashier",
  guard: "Gate guard (trip counter)",
  cook: "Cook",
  platform_admin: "Mine360 platform team",
};

/** ADD-38: budget categories. */
export const BUDGET_CATEGORY_LABELS: Record<BudgetCategory, string> = {
  fuel: "Fuel",
  food: "Food",
  parts: "Parts",
  ppe: "PPE",
  transport: "Transport",
  other: "Other",
  salaries: "Salaries",
};

export const BUDGET_LINE_STATE_LABELS: Record<BudgetLineState, string> = {
  pending: "Waiting for the Boss",
  approved: "Approved",
  rejected: "Rejected",
};

/** Machine types; the wash plant and generator are machines too (ADD-51). */
export const EQUIPMENT_CATEGORY_LABELS: Record<EquipmentCategory, string> = {
  excavator: "Excavator",
  loader: "Loader",
  tipper: "Tipper truck",
  dozer: "Dozer",
  grader: "Grader",
  water_bowser: "Water bowser",
  generator: "Generator",
  pump: "Pump",
  wash_plant: "Wash plant",
  other: "Other",
};

/** ADD-48: excavator tasks. */
export const EXCAVATOR_TASK_LABELS: Record<ExcavatorTaskKind, string> = {
  scraping: "Scraping / stripping",
  loading_tippers: "Loading tippers",
  stockpiling: "Stockpiling",
  road_work: "Road work",
  other: "Other",
};

/** ADD-43: ore grade labels. */
export const ORE_GRADE_LABEL_TEXT: Record<OreGradeLabel, string> = { high: "High grade", low: "Low grade" };

/** ADD-62: the known charges on a cash request. */
export const CASH_CHARGE_LABELS = { transport: "Transport", delivery: "Delivery", fees: "Fees", other: "Other charge" } as const;
