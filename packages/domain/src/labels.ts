// Display labels for the role scope v2 records (docs/role-scope.md). Pure text, no calculations.
import type { DashboardMachineState, FuelRequestState, Permission, ProblemKind, Role, ShiftRequestKind, ShiftRequestState } from "@mine360/schemas";

export const SHIFT_REQUEST_KIND_LABELS: Record<ShiftRequestKind, string> = {
  food: "Food or water",
  ppe: "PPE",
  tools: "Tools",
  equipment: "Equipment",
  assistance: "Assistance",
  other: "Other",
};

export const SHIFT_REQUEST_STATE_LABELS: Record<ShiftRequestState, string> = {
  open: "With the supervisor",
  escalated: "With the Project Manager",
  approved: "Approved",
  rejected: "Rejected",
  fulfilled: "Delivered",
};

export const FUEL_REQUEST_STATE_LABELS: Record<FuelRequestState, string> = {
  requested: "Waiting for the Project Manager",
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
  "cash.approve": "Approve or reject cash requests",
  "cash.release": "Release cash",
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
};

export const ROLE_LABELS: Record<Role, string> = {
  boss: "Owner / Boss",
  project_manager: "Project Manager",
  supervisor: "Section Supervisor",
  employee: "Employee (operators, drivers, workers)",
  storekeeper: "Fuel Controller",
  cashier: "Cashier",
  platform_admin: "Mine360 platform team",
};
